"""Verify the production S3 code against a local Moto S3 endpoint."""

from io import BytesIO
from os import environ
from uuid import uuid4

from moto.server import ThreadedMotoServer

from ingestion import index_document, save_document
from retrieval import database, retrieve
from storage import object_store, validate_storage


class Fixture:
    filename = "storage-smoke.txt"
    content_type = "text/plain"
    content = b"The storage smoke test phrase is evergreen prism."

    def __init__(self):
        self.file = BytesIO(self.content)


def main():
    environ.update(UPLOAD_STORAGE="s3", S3_ENDPOINT_URL="http://127.0.0.1:5000",
                   S3_BUCKET="intellisearch-smoke", AWS_REGION="us-east-1",
                   AWS_ACCESS_KEY_ID="local-moto", AWS_SECRET_ACCESS_KEY="local-moto")
    server = ThreadedMotoServer(ip_address="127.0.0.1", port=5000, verbose=False)
    server.start()
    try:
        client, bucket = object_store()
        client.create_bucket(Bucket=bucket)
        validate_storage()
        org, workspace, user = uuid4(), uuid4(), uuid4()
        with database().connection() as connection:
            connection.execute("INSERT INTO organizations (id, name) VALUES (%s, %s)", (org, f"Storage smoke {org}"))
            connection.execute(
                "INSERT INTO users (id, org_id, email, password_hash, name) VALUES (%s, %s, %s, %s, %s)",
                (user, org, f"{user}@example.invalid", "invalid-smoke-password-hash", "Storage smoke"),
            )
            connection.execute("INSERT INTO workspaces (id, org_id, owner_id, name) VALUES (%s, %s, %s, %s)",
                               (workspace, org, user, "Storage smoke"))
        try:
            saved, status, _ = save_document(Fixture(), workspace, user)
            assert status == 202, status
            document, _, pages = saved
            with database().connection() as connection:
                ref = connection.execute("SELECT storage_path FROM documents WHERE id=%s", (document,)).fetchone()
            key = f"{workspace}/{document}.txt"
            assert ref["storage_path"] == f"s3://{bucket}/{key}"
            with client.get_object(Bucket=bucket, Key=key)["Body"] as body:
                assert body.read() == Fixture.content
            index_document(document, pages)
            chunks = retrieve(workspace, "What is the storage smoke test phrase?")
            assert any(chunk["document_id"] == document and "evergreen prism" in chunk["content"] for chunk in chunks)
        finally:
            with database().connection() as connection:
                connection.execute("DELETE FROM workspaces WHERE id=%s", (workspace,))
                connection.execute("DELETE FROM users WHERE id=%s", (user,))
                connection.execute("DELETE FROM organizations WHERE id=%s", (org,))
        print("PASS S3 object round-trip, database reference, indexing and scoped retrieval")
    finally:
        server.stop()


if __name__ == "__main__":
    main()
