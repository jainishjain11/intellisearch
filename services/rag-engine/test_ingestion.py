from io import BytesIO
from types import SimpleNamespace
from uuid import uuid4

import ingestion
import pytest
from retrieval import vector_literal


@pytest.mark.parametrize(("name", "mime", "content", "status"), [
    ("test.exe", "application/octet-stream", b"test", 415),
    ("test.pdf", "application/pdf", b"not a PDF", 422),
    ("test.txt", "text/plain", b"\x00", 422),
    ("test.md", "text/markdown", b"  ", 422),
])
def test_invalid_upload_leaves_no_file(tmp_path, monkeypatch, name, mime, content, status):
    monkeypatch.setattr(ingestion, "UPLOAD_DIR", tmp_path)
    monkeypatch.setattr(ingestion, "object_store", lambda: None)
    upload = SimpleNamespace(filename=name, content_type=mime, file=BytesIO(content))
    assert ingestion.save_document(upload, uuid4(), uuid4())[1] == status
    assert not list(tmp_path.iterdir())


@pytest.mark.parametrize("values", [[0.0] * 383, [float("nan")] * 384])
def test_invalid_embeddings_are_rejected(values):
    with pytest.raises(ValueError):
        vector_literal(values)
