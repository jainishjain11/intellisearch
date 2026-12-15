import logging
import os
from tempfile import TemporaryDirectory
from pathlib import Path
from uuid import uuid4
from zipfile import ZipFile

from docx import Document
from psycopg.types.json import Jsonb
from pypdf import PdfReader

from retrieval import chunk_pages, database, embed
from storage import object_store

MAX_FILE_BYTES = 20 * 1024 * 1024
UPLOAD_DIR = Path(os.getenv("UPLOAD_DIR", "/app/uploads"))
FILE_TYPES = {
    ".pdf": {"application/pdf"},
    ".docx": {"application/vnd.openxmlformats-officedocument.wordprocessingml.document"},
    ".txt": {"text/plain"},
    ".md": {"text/plain", "text/markdown", "text/x-markdown", "application/octet-stream"},
}
logger = logging.getLogger("uvicorn.error")


def recover_interrupted():
    # Compose runs one indexing process. A stopped process cannot resume its background tasks.
    with database().connection() as connection:
        connection.execute("UPDATE documents SET status='failed' WHERE status IN ('pending', 'indexing')")


def delete_document(document_id, owner_id):
    with database().connection() as connection:
        document = connection.execute(
            """SELECT d.status, d.storage_path, d.workspace_id, d.filename
               FROM documents d JOIN workspaces w ON w.id=d.workspace_id
               WHERE d.id=%s AND w.owner_id=%s FOR UPDATE OF d""",
            (document_id, owner_id),
        ).fetchone()
        if not document:
            return 404
        if document["status"] in ("pending", "indexing"):
            return 409
        name = f"{document_id}{Path(document['filename']).suffix.lower()}"
        stored = document["storage_path"]
        if stored.startswith("s3://"):
            store = object_store()
            if store is None:
                raise RuntimeError("The document bucket is not configured")
            client, bucket = store
            key = f"{document['workspace_id']}/{name}"
            if stored != f"s3://{bucket}/{key}":
                raise RuntimeError("The document storage reference is inconsistent")
            client.delete_object(Bucket=bucket, Key=key)
        else:
            path = UPLOAD_DIR / name
            if Path(stored) != path:
                raise RuntimeError("The document storage reference is inconsistent")
            path.unlink(missing_ok=True)
        connection.execute("DELETE FROM documents WHERE id=%s", (document_id,))
        return 204


def extract(path, suffix):
    if suffix == ".pdf":
        with path.open("rb") as file:
            if file.read(5) != b"%PDF-":
                raise ValueError("Invalid PDF")
        reader = PdfReader(path)
        if reader.is_encrypted:
            raise ValueError("Encrypted PDF")
        return [(number, page.extract_text() or "") for number, page in enumerate(reader.pages, 1)]
    if suffix == ".docx":
        with ZipFile(path) as archive:
            entries = archive.infolist()
            if len(entries) > 10000 or sum(entry.file_size for entry in entries) > 100 * 1024 * 1024:
                raise ValueError("Document expands beyond supported size")
        document = Document(path)
        blocks = [paragraph.text for paragraph in document.paragraphs]
        for table in document.tables:
            blocks.extend(" ".join(cell.text for cell in row.cells) for row in table.rows)
        return [(None, "\n".join(blocks))]
    text = path.read_text(encoding="utf-8-sig")
    if "\x00" in text:
        raise ValueError("Binary text document")
    return [(None, text)]


def index_document(document_id, pages):
    try:
        with database().connection() as connection:
            claimed = connection.execute(
                "UPDATE documents SET status='indexing' WHERE id=%s AND status='pending' RETURNING id",
                (document_id,),
            ).fetchone()
        if not claimed:
            return
        chunks = list(chunk_pages(pages))
        if not chunks:
            raise ValueError("No indexable content")
        with database().connection() as connection, connection.cursor() as cursor:
            for start in range(0, len(chunks), 32):
                batch = chunks[start:start + 32]
                vectors = embed([content for content, _ in batch])
                cursor.executemany(
                    """INSERT INTO chunks (document_id, content, embedding, chunk_index, metadata)
                       VALUES (%s, %s, %s::vector(384), %s, %s)""",
                    [(document_id, content, vector, start + index, Jsonb(metadata))
                     for index, ((content, metadata), vector) in enumerate(zip(batch, vectors, strict=True))],
                )
            cursor.execute("UPDATE documents SET status='indexed' WHERE id=%s", (document_id,))
    except Exception as error:
        logger.error("Indexing failed document_id=%s error_type=%s", document_id, type(error).__name__)
        with database().connection() as connection:
            connection.execute("UPDATE documents SET status='failed' WHERE id=%s", (document_id,))


def save_document(file, workspace_id, uploaded_by):
    filename = (file.filename or "").replace("\\", "/").rsplit("/", 1)[-1]
    suffix = Path(filename).suffix.lower()
    mime = (file.content_type or "").split(";", 1)[0].lower()
    if not filename or len(filename) > 255 or mime not in FILE_TYPES.get(suffix, ()):
        return None, 415, "Upload a supported PDF, DOCX, TXT, or MD file."
    document_id = uuid4()
    store = object_store()
    temporary = TemporaryDirectory() if store else None
    directory = Path(temporary.name) if temporary else UPLOAD_DIR
    directory.mkdir(parents=True, exist_ok=True)
    path = directory / f"{document_id}{suffix}"
    object_key = None
    keep = False
    try:
        size = 0
        with path.open("xb") as destination:
            while block := file.file.read(64 * 1024):
                size += len(block)
                if size > MAX_FILE_BYTES:
                    return None, 413, "File exceeds the 20 MB limit."
                destination.write(block)
        try:
            pages = extract(path, suffix)
            if not any(text.strip() for _, text in pages):
                raise ValueError("No extractable text")
            if sum(len(text) for _, text in pages) > 2_000_000:
                raise ValueError("Too much extracted text")
        except Exception:
            return None, 422, "The file is malformed, contains no extractable text, or exceeds processing limits."
        storage_path = str(path)
        if store:
            client, bucket = store
            key = f"{workspace_id}/{path.name}"
            with path.open("rb") as source:
                client.put_object(Bucket=bucket, Key=key, Body=source, ContentType=mime)
            object_key = key
            storage_path = f"s3://{bucket}/{key}"
        with database().connection() as connection:
            connection.execute(
                """INSERT INTO documents (id, workspace_id, filename, storage_path, status, uploaded_by)
                   VALUES (%s, %s, %s, %s, 'pending', %s)""",
                (document_id, workspace_id, filename, storage_path, uploaded_by),
            )
        keep = True
        return (document_id, filename, pages), 202, None
    finally:
        if temporary:
            temporary.cleanup()
        elif not keep:
            path.unlink(missing_ok=True)
        if object_key and not keep:
            try:
                client.delete_object(Bucket=bucket, Key=object_key)
            except Exception as error:
                logger.warning("Upload cleanup failed document_id=%s error_type=%s", document_id, type(error).__name__)
