# IntelliSearch

IntelliSearch is a document question-answering app for personal learning and demos. It helps you find an answer across uploaded files and see which document, chunk, and page support it.

- Create private workspaces and upload PDF, DOCX, TXT, and Markdown files up to 20 MB.
- Follow indexing status and stream answers with citations. Questions without supporting material receive a no-answer response.
- Ask calculations through the MCP calculator. Document questions use the MCP knowledge-base server.
- Delete an owned document, its original file, and its indexed chunks.

## Quick start on Windows

Install Docker Desktop with Docker Compose 2.24 or later. Run these commands from the repository root in PowerShell.

```powershell
if (!(Test-Path apps/gateway/.env)) {
    Copy-Item apps/gateway/.env.example apps/gateway/.env
}
if (!(Test-Path services/rag-engine/.env)) {
    Copy-Item services/rag-engine/.env.example services/rag-engine/.env
}
```

Set `JWT_SECRET` in `apps/gateway/.env` to a random value of at least 32 bytes. This command generates a value to copy into the local file:

```powershell
$bytes = New-Object byte[] 48
$rng = [Security.Cryptography.RandomNumberGenerator]::Create()
try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
[Convert]::ToBase64String($bytes)
```

Set at least one of `GROQ_API_KEY`, `GEMINI_API_KEY`, or `OPENROUTER_API_KEY` in `services/rag-engine/.env` for live answers. Use free-tier projects with paid usage disabled. The full live smoke suite exercises all configured fallbacks and requires Groq and Gemini. OpenRouter uses the free-only route.

```powershell
docker compose -f infra/docker-compose.yml up --build -d
docker compose -f infra/docker-compose.yml ps
```

Open [IntelliSearch on localhost](http://localhost:3000), select **Open workspace**, and create an account or sign in. Create a workspace, upload a document, and wait until it says **indexed**. The first upload can take longer while the local embedding model downloads. Ask a question about a fact in the file and inspect the cited source. Try `What is 4821 multiplied by 37?` to exercise the calculator.

Compose binds the browser and API ports to loopback by default. PostgreSQL, the RAG engine, and both MCP servers communicate over the Docker network. To use an alternate database for local Compose, supply `INTELLISEARCH_DATABASE_URL` for both backend services through Compose interpolation.

## Architecture

```mermaid
flowchart LR
  W[Next.js web] -->|JWT, upload, SSE| G[Fastify gateway]
  G -->|Authorized workspace| R[FastAPI RAG engine]
  G --> P[(PostgreSQL with pgvector)]
  R --> P
  R --> S[(Local volume or private S3-compatible storage)]
  R --> L[Groq, Gemini, OpenRouter Free]
  R -->|MCP| K[Knowledge base]
  K -->|Scoped retrieval| R
  R -->|MCP| C[Calculator]
```

The gateway checks workspace ownership. The RAG engine uses Python 3.11, Sentence Transformers, and `all-MiniLM-L6-v2` to produce 384-dimensional embeddings. The browser uses Next.js 16, React, TypeScript, Tailwind CSS, and Three.js.

| Path | Contents |
|---|---|
| `apps/web` | Landing page and workspace UI |
| `apps/gateway` | Authentication, access control, and public API |
| `services/rag-engine` | Ingestion, retrieval, storage, provider fallback, and the MCP client |
| `mcp-servers` | Calculator and knowledge-base servers |
| `infra` | Compose configuration and PostgreSQL initialization |
| `scripts` and `docs` | Acceptance tests, architecture, deployment notes, and demo assets |

## Verification

```powershell
npm ci --prefix apps/gateway
npm --prefix apps/gateway test
npm ci --prefix apps/web
npm --prefix apps/web run build
powershell -NoProfile -File scripts/smoke.ps1
```

The [test guide](docs/test.md) covers pytest, the S3 emulator, and the optional hosted smoke test. The live smoke suite uploads synthetic fixtures. Provider requests for real workspace questions can include retrieved document excerpts.

## Hosting and limitations

Local Compose is the tested zero-budget setup. The [zero-budget deployment guide](docs/deployment.md) compares free hosted options and their constraints. This repository has no verified public application deployment.

Indexing runs in one RAG process. Very large extraction jobs are bounded, and PDFs need extractable text. The app has no OCR, web search, or admin dashboard. Free model availability and quotas can change.

[Desktop landing](docs/screenshots/landing.jpg) · [Mobile landing](docs/screenshots/mobile.jpg) · [Workspace](docs/screenshots/workspace.jpg) · [Walkthrough](docs/screenshots/walkthrough.webm) · [Architecture image](docs/intellisearch_architecture.png)

## License

The repository has no project-wide license file. The gateway package contains legacy ISC metadata. The bundled Geist font has its own [SIL Open Font License](apps/web/src/app/fonts/OFL.txt).
