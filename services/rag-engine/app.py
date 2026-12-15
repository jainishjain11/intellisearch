import json
from contextlib import aclosing, asynccontextmanager
from typing import Annotated
from uuid import UUID

from fastapi import BackgroundTasks, FastAPI, Header, HTTPException, Request
from fastapi.responses import Response, StreamingResponse
from fastapi.encoders import jsonable_encoder
from pydantic import BaseModel, StringConstraints
from python_multipart.exceptions import MultipartParseError
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import UploadFile
from starlette.formparsers import MultiPartException, MultiPartParser

from ingestion import MAX_FILE_BYTES, delete_document, index_document, recover_interrupted, save_document
from agent import InvalidCalculation, TOOL_ERROR, ToolUnavailable, answer_query, stream_query
from providers import ProviderUnavailable
from retrieval import database, retrieve
from storage import validate_storage


@asynccontextmanager
async def lifespan(_app):
    await run_in_threadpool(validate_storage)
    await run_in_threadpool(recover_interrupted)
    try:
        yield
    finally:
        database().close()
        database.cache_clear()


app = FastAPI(lifespan=lifespan)


class Query(BaseModel):
    workspace_id: UUID
    query: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000)]


@app.get("/health")
def health():
    return {"status": "ok"}


@app.post("/internal/ingest", status_code=202)
async def ingest(request: Request, workspace_id: UUID, uploaded_by: UUID, tasks: BackgroundTasks):
    if not request.headers.get("content-type", "").lower().startswith("multipart/form-data;"):
        raise HTTPException(415, "Send a multipart document upload.")
    oversized = False

    async def bounded_stream():
        nonlocal oversized
        size = 0
        async for block in request.stream():
            size += len(block)
            if size > MAX_FILE_BYTES + 64 * 1024:
                oversized = True
                raise MultiPartException("File exceeds the 20 MB limit.")
            yield block

    try:
        form = await MultiPartParser(request.headers, bounded_stream(), max_files=1, max_fields=0).parse()
    except (MultiPartException, MultipartParseError):
        if oversized:
            raise HTTPException(413, "File exceeds the 20 MB limit.") from None
        raise HTTPException(400, "Send a valid multipart request with one file.") from None
    try:
        file = form.get("file")
        if not isinstance(file, UploadFile):
            raise HTTPException(400, "Select a file to upload.")
        document, status, error = await run_in_threadpool(save_document, file, workspace_id, uploaded_by)
        if error:
            raise HTTPException(status, error)
        document_id, filename, pages = document
        tasks.add_task(index_document, document_id, pages)
        return {"id": document_id, "filename": filename, "status": "pending"}
    finally:
        await form.close()


@app.post("/internal/query")
def query(request: Query):
    return {"chunks": retrieve(request.workspace_id, request.query)}


@app.delete("/internal/documents/{document_id}")
def remove_document(document_id: UUID, x_owner_id: Annotated[UUID, Header()]):
    return Response(status_code=delete_document(document_id, x_owner_id))


@app.post("/internal/chat")
async def chat(request: Query):
    try:
        return await answer_query(request.query, request.workspace_id)
    except InvalidCalculation:
        raise HTTPException(422, "The calculator could not evaluate that expression.") from None
    except ToolUnavailable:
        raise HTTPException(503, TOOL_ERROR) from None
    except ProviderUnavailable:
        raise HTTPException(503, "Answer generation is temporarily unavailable.") from None


@app.post("/internal/agent/run")
async def agent_run(request: Query):
    async def events():
        async with aclosing(stream_query(request.query, request.workspace_id)) as stream:
            async for event, payload in stream:
                yield f"event: {event}\ndata: {json.dumps(jsonable_encoder(payload))}\n\n"

    return StreamingResponse(events(), media_type="text/event-stream", headers={"Cache-Control": "no-cache"})
