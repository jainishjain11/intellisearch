import json
import math
import os
from functools import lru_cache
from threading import Lock

from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

DIMENSIONS = 384
MIN_SIMILARITY = 0.35
UNKNOWN = "I don't know based on the available information."
model_lock = Lock()


@lru_cache(maxsize=1)
def database():
    def configure(connection):
        connection.execute("SET search_path TO intellisearch, extensions, public")
        if connection.execute("SELECT current_schema() AS name").fetchone()["name"] != "intellisearch":
            raise RuntimeError("Create the private intellisearch schema before startup")
        connection.commit()

    private_schema = os.getenv("DATABASE_SCHEMA") == "intellisearch"
    return ConnectionPool(os.environ["DATABASE_URL"], min_size=0, max_size=8,
                          kwargs={"row_factory": dict_row}, configure=configure if private_schema else None)


@lru_cache(maxsize=1)
def model():
    model_path = os.getenv("MINILM_ONNX_DIR")
    if model_path:
        from minilm_onnx import MiniLM
        return MiniLM(model_path)
    from sentence_transformers import SentenceTransformer

    return SentenceTransformer(os.getenv("EMBEDDING_MODEL", "all-MiniLM-L6-v2"),
                               device="cpu", trust_remote_code=False)


def vector_literal(values):
    floats = [float(value) for value in values]
    if len(floats) != DIMENSIONS or not all(math.isfinite(value) for value in floats):
        raise ValueError("Expected a finite 384-dimensional embedding")
    return json.dumps(floats, separators=(",", ":"))


def embed(texts):
    import numpy as np

    # Encode every part of the chunk within MiniLM's context window.
    with model_lock:
        encoder = model()
        tokenizer = encoder.tokenizer
        limit = encoder.max_seq_length - tokenizer.num_special_tokens_to_add()
        groups = []
        for text in texts:
            tokens = tokenizer.encode(text, add_special_tokens=False, verbose=False)
            if not tokens:
                raise ValueError("Cannot embed empty text")
            groups.append([tokenizer.decode(tokens[i:i + limit]) for i in range(0, len(tokens), limit)])
        vectors = encoder.encode([part for group in groups for part in group],
                                 batch_size=16, normalize_embeddings=True)
        offset = 0
        result = []
        for group in groups:
            result.append(vector_literal(np.mean(vectors[offset:offset + len(group)], axis=0)))
            offset += len(group)
        return result


def chunk_pages(pages):
    with model_lock:
        tokenizer = model().tokenizer
        for page, text in pages:
            tokens = tokenizer.encode(text, add_special_tokens=False, verbose=False)
            for start in range(0, len(tokens), 450):
                end = min(start + 500, len(tokens))
                content = tokenizer.decode(tokens[start:end]).strip()
                if content:
                    yield content, {"page": page} if page is not None else {}
                if end == len(tokens):
                    break


def retrieve(workspace_id, query):
    query_vector, = embed([query])
    with database().connection() as connection:
        return connection.execute(
            """
            SELECT c.id AS chunk_id, d.id AS document_id, d.filename, c.content, c.metadata,
                   1 - (c.embedding <=> %(embedding)s::vector(384)) AS similarity
            FROM chunks c
            JOIN documents d ON d.id = c.document_id
            WHERE d.workspace_id = %(workspace)s AND d.status = 'indexed'
            ORDER BY c.embedding <=> %(embedding)s::vector(384), c.id
            LIMIT 5
            """,
            {"embedding": query_vector, "workspace": workspace_id},
        ).fetchall()


def relevant(chunks):
    return [chunk for chunk in chunks if chunk["similarity"] >= MIN_SIMILARITY]
