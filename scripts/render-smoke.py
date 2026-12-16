"""Run against the bundled backend using a disposable database schema and bucket."""

import json
import os
import time
from uuid import uuid4

import httpx


def main():
    base = os.environ["SMOKE_BACKEND_URL"]
    origin = os.environ["SMOKE_WEB_ORIGIN"]
    credentials = {"email": f"bundle-{uuid4()}@example.invalid", "name": "Bundle smoke",
                   "password": uuid4().hex}
    with httpx.Client(base_url=base, timeout=100, headers={"Origin": origin}) as client:
        for _ in range(25):
            try:
                if client.get("/health", timeout=3).is_success:
                    break
            except httpx.TransportError:
                pass
            time.sleep(1)
        else:
            raise AssertionError("Backend did not become healthy")
        client.post("/api/auth/register", json=credentials).raise_for_status()
        login = client.post("/api/auth/login", json=credentials).raise_for_status()
        cookie = login.headers["set-cookie"]
        assert "HttpOnly" in cookie and "Secure" in cookie and "SameSite=Strict" in cookie
        refresh = client.post("/api/auth/refresh", headers={"Cookie": cookie.split(";")[0]}).raise_for_status()
        client.headers["Authorization"] = "Bearer " + refresh.json()["accessToken"]
        workspace = client.post("/api/workspaces", json={"name": "Bundle smoke"}).raise_for_status().json()["id"]
        route = f"/api/workspaces/{workspace}"
        preflight = client.options(route + "/documents", headers={
            "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "authorization"
        }).raise_for_status()
        assert preflight.headers["access-control-allow-origin"] == origin
        upload = client.post(route + "/documents", files={
            "file": ("evacuation.txt", b"The emergency evacuation code for Project Auroral is cobalt kestrel.", "text/plain")
        }).raise_for_status()
        document = upload.json()["id"]
        for _ in range(60):
            listing = client.get(route + "/documents").raise_for_status().json()
            status = next(row["status"] for row in listing if row["id"] == document)
            if status == "indexed":
                break
            assert status != "failed"
            time.sleep(1)
        else:
            raise AssertionError("Indexing did not finish")
        print("PASS health, registration, secure session, upload CORS and indexing", flush=True)

        def chat(question):
            with client.stream("POST", route + "/chat", json={"message": question},
                               headers={"Accept": "text/event-stream"}) as response:
                response.raise_for_status()
                assert response.headers["content-type"].startswith("text/event-stream")
                kind = None
                for line in response.iter_lines():
                    if line.startswith("event: "):
                        kind = line[7:]
                    elif line.startswith("data: "):
                        yield kind, json.loads(line[6:])

        events = list(chat("What is the emergency evacuation code for Project Auroral?"))
        assert events[-1] == ("done", {"tool": "search_documents"}), [name for name, _ in events]
        assert "cobalt kestrel" in "".join(data["text"] for kind, data in events if kind == "token").lower()
        assert any(c["document_id"] == document and c["chunk_id"]
                   for kind, data in events if kind == "citations" for c in data["citations"])
        events = list(chat("What is 4821 multiplied by 37?"))
        assert events[-1] == ("done", {"tool": "calculate"}), [name for name, _ in events]
        assert "".join(data["text"] for kind, data in events if kind == "token") == "178377"
        assert client.delete(f"/api/documents/{document}").status_code == 204
        assert client.get(route + "/documents").raise_for_status().json() == []
        print("PASS knowledge-base and calculator MCP, SSE citations and deletion", flush=True)


if __name__ == "__main__":
    main()
