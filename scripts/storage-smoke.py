"""Verify the production S3 code against a local Moto S3 endpoint."""

from io import BytesIO
from os import environ
from uuid import uuid4

from moto.server import ThreadedMotoServer
from botocore.exceptions import ClientError

from ingestion import delete_document, index_document, save_document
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
        org, workspace, other_workspace, user = uuid4(), uuid4(), uuid4(), uuid4()
        with database().connection() as connection:
            connection.execute("INSERT INTO organizations (id, name) VALUES (%s, %s)", (org, f"Storage smoke {org}"))
            connection.execute(
                "INSERT INTO users (id, org_id, email, password_hash, name) VALUES (%s, %s, %s, %s, %s)",
                (user, org, f"{user}@example.invalid", "invalid-smoke-password-hash", "Storage smoke"),
            )
            connection.execute("INSERT INTO workspaces (id, org_id, owner_id, name) VALUES (%s, %s, %s, %s)",
                               (workspace, org, user, "Storage smoke"))
            connection.execute("INSERT INTO workspaces (id, org_id, owner_id, name) VALUES (%s, %s, %s, %s)",
                               (other_workspace, org, user, "Other storage smoke"))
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
            second, status, _ = save_document(Fixture(), other_workspace, user)
            assert status == 202
            other_document, _, other_pages = second
            index_document(other_document, other_pages)
            chunks = retrieve(workspace, "What is the storage smoke test phrase?")
            assert chunks and all(chunk["document_id"] == document for chunk in chunks)
            assert "evergreen prism" in chunks[0]["content"]
            assert delete_document(document, uuid4()) == 404
            assert delete_document(document, user) == 204
            assert retrieve(workspace, "What is the storage smoke test phrase?") == []
            assert retrieve(other_workspace, "What is the storage smoke test phrase?")[0]["document_id"] == other_document
            try:
                client.head_object(Bucket=bucket, Key=key)
            except ClientError as error:
                assert error.response["ResponseMetadata"]["HTTPStatusCode"] == 404
            else:
                raise AssertionError("Deleted document object remains in storage")
        finally:
            with database().connection() as connection:
                connection.execute("DELETE FROM workspaces WHERE id IN (%s, %s)", (workspace, other_workspace))
                connection.execute("DELETE FROM users WHERE id=%s", (user,))
                connection.execute("DELETE FROM organizations WHERE id=%s", (org,))
        print("PASS S3 upload, indexing, scoped retrieval and owner-only deletion")
    finally:
        server.stop()


if __name__ == "__main__":
    main()
