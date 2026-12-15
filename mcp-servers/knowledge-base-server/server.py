import logging
import os
from uuid import UUID

import httpx
from mcp.server.fastmcp import FastMCP
from mcp.server.transport_security import TransportSecuritySettings

server = FastMCP(
    "knowledge-base-server", host="0.0.0.0", port=8001,
    stateless_http=True, json_response=True,
    transport_security=TransportSecuritySettings(
        allowed_hosts=["knowledge-base-server:8001", "localhost:8001"],
    ),
)
logger = logging.getLogger(__name__)


@server.tool()
async def search_documents(query: str, workspace_id: UUID) -> dict:
    """Return document chunks relevant to a search within the supplied workspace."""
    query = query.strip()
    if not query or len(query) > 4000:
        return {"error": "invalid_query"}
    try:
        engine = os.getenv("RAG_ENGINE_URL", "http://rag-engine:8000")
        if "://" not in engine:
            engine = "http://" + engine
        async with httpx.AsyncClient(timeout=15, follow_redirects=False) as client:
            response = await client.post(
                engine + "/internal/query",
                json={"workspace_id": str(workspace_id), "query": query},
            )
            response.raise_for_status()
            return {"chunks": response.json()["chunks"]}
    except (httpx.HTTPError, ValueError, KeyError) as error:
        logger.warning("Retrieval failed error_type=%s", type(error).__name__)
        return {"error": "retrieval_unavailable"}


if __name__ == "__main__":
    server.run(transport="streamable-http")
