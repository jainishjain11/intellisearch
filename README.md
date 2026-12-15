# IntelliSearch RAG Platform

See the [specification](docs/spec.md), [sprint plan](docs/todo.md), and [acceptance checks](docs/test.md).
For public hosting, see the [deployment guide](docs/deployment.md).

Start from the repository root with Docker running. Copy the gateway and RAG
environment templates to their service-local `.env` files if those files are
absent. Set a random secret of at least 32 bytes as `JWT_SECRET` in
`apps/gateway/.env` and put the provider keys in `services/rag-engine/.env`.
Then run with Docker Compose 2.24 or newer:

```powershell
docker compose -f infra/docker-compose.yml up --build -d
```

Open the web app at http://localhost:3000. The gateway listens on port 4000. PostgreSQL and the RAG engine are accessible through the Compose network. Service-specific `.env` files can override the checked-in templates.

The first upload may take longer while the RAG engine downloads the local
embedding model.

The browser streams cited answers from the gateway. The gateway also serves
JSON answers for API clients. The calculator and knowledge base communicate
with the RAG engine over MCP inside the Compose network.

## Architecture

```mermaid
flowchart LR
  W[Next.js browser] -->|JWT, uploads, SSE| G[Fastify gateway]
  G -->|Workspace-scoped requests| R[FastAPI RAG engine]
  G --> P[(PostgreSQL + pgvector)]
  R --> P
  R --> S[(Local volume or private S3 bucket)]
  R --> L[Groq, Gemini, free OpenRouter]
  R -->|MCP| K[Knowledge base]
  K --> R
  R -->|MCP| C[Calculator]
```

## Screenshots

[Desktop landing page](docs/screenshots/landing.jpg) ·
[Mobile landing page](docs/screenshots/mobile.jpg) ·
[Workspace with a cited answer](docs/screenshots/workspace.jpg) ·
[Recorded walkthrough](docs/screenshots/walkthrough.webm)

## Verification

Run the local acceptance suite with `powershell -NoProfile -File scripts/smoke.ps1`.
The gateway unit tests run with `npm --prefix apps/gateway test` after installing
its dependencies. The smoke suite uses synthetic documents and checks that
workspace owners can delete originals and their indexed chunks.
