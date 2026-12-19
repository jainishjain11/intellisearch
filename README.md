# IntelliSearch

An AI-powered knowledge base search platform. Upload your documents, ask questions in plain English, and get streamed answers with citations pointing back to the source. IntelliSearch combines a Retrieval-Augmented Generation (RAG) pipeline, an LLM agent, and the Model Context Protocol (MCP) as a standardized tool layer.

## Motivation

Company knowledge is scattered across PDFs, wikis, and documents, and generic chatbots can't answer questions about private data. IntelliSearch grounds every answer in the user's own documents, cites its sources, and says so when it doesn't know instead of guessing.

## Features

- **Document ingestion** for PDF, DOCX, TXT and Markdown, with chunking, local embeddings and per-document indexing status
- **Cited answers.** Every response links back to the source document and chunk
- **Honest fallbacks.** When nothing relevant is found, the system says so
- **Agent with MCP tools.** The agent decides whether to search the knowledge base, use a calculator, or answer directly. Each tool is a standalone MCP server, so new tools can be added without changing the agent core
- **Streaming chat** over Server-Sent Events
- **Workspaces.** Documents and retrieval are scoped per workspace
- **Zero-cost LLM stack.** Free-tier LLM APIs with automatic provider fallback, and fully local embeddings
- **Liquid glass UI** and an animated landing page with scroll-driven reveals and a WebGL hero background

## Architecture

```mermaid
flowchart TD
    U[User] --> W[Next.js frontend :3000]
    W --> G[Node.js API gateway :4000<br/>auth, routing, rate limits]
    G --> R[Python RAG + agent engine :8000<br/>internal only]
    R --> DB[(PostgreSQL + pgvector :5432)]
    R --> L[LLM providers<br/>Groq → Gemini → OpenRouter]
    R --> M[MCP tool servers<br/>knowledge base, calculator]
    M --> DB
```

Only the web app and the gateway are publicly reachable. The RAG engine, MCP servers and database stay on the internal Docker network.

### How a question is answered

1. The gateway authenticates the request and forwards it to the RAG engine.
2. The agent receives the question and conversation history, then chooses to answer directly, call `search_documents`, or call `calculate`.
3. `search_documents` embeds the query and runs a cosine-similarity search in pgvector, scoped to the workspace (top 5 chunks).
4. If every similarity score falls below the threshold, the agent reports that nothing relevant was found.
5. The answer streams back token by token with its citations.

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | Next.js (App Router), TypeScript, Tailwind CSS, shadcn/ui |
| Landing page motion | Framer Motion, GSAP + ScrollTrigger, Lenis, Three.js / React Three Fiber |
| API gateway | Node.js, Fastify, JWT auth |
| RAG / agent engine | Python 3.11, FastAPI |
| Tool layer | Model Context Protocol (custom MCP servers) |
| Database | PostgreSQL 16 + pgvector |
| Embeddings | `sentence-transformers` `all-MiniLM-L6-v2` (384 dimensions, runs locally) |
| LLMs | Groq (primary), Google Gemini (fallback), OpenRouter free models (last resort) |
| Infrastructure | Docker, Docker Compose, GitHub Actions |
| Testing | Pytest, Jest, PowerShell smoke tests |

### LLM provider fallback

Free tiers can throttle without warning, so no single provider is a dependency. Each LLM call tries Groq first, falls back to Gemini on a 429 or 5xx, then to OpenRouter, and finally returns a friendly "service busy" message. Embeddings run locally, so document ingestion is never rate-limited.

## Getting started

### Prerequisites

- Docker Desktop (with WSL2 on Windows)
- Git
- API keys from [Groq](https://console.groq.com) and [Google AI Studio](https://aistudio.google.com), and optionally [OpenRouter](https://openrouter.ai)

### Run locally (PowerShell)

```powershell
git clone https://github.com/<your-username>/intellisearch.git
cd intellisearch

# Create the env file, then add your API keys
Copy-Item .env.example .env
notepad .env

# Build and start everything
docker compose -f infra/docker-compose.yml up --build -d
docker compose -f infra/docker-compose.yml ps
```

The first start downloads the embedding model, so allow a minute or two.

Check that the services are up:

```powershell
Invoke-RestMethod http://localhost:4000/health
Invoke-RestMethod http://localhost:8000/health
```

Open <http://localhost:3000>, register an account, create a workspace, upload a document and ask a question.

Stop everything with `docker compose -f infra/docker-compose.yml down` (add `-v` to also delete the database volume).

### Environment variables

| Variable | Service | Purpose |
|---|---|---|
| `JWT_SECRET` | gateway | Signs access tokens. Use a long random value |
| `DATABASE_URL` | gateway, rag-engine | Postgres connection string |
| `RAG_ENGINE_URL` | gateway | Internal URL of the RAG engine |
| `LLM_PROVIDER_ORDER` | rag-engine | Fallback order, default `groq,gemini,openrouter` |
| `GROQ_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY` | rag-engine | Provider keys |
| `EMBEDDING_MODE`, `EMBEDDING_MODEL` | rag-engine | `local` and `all-MiniLM-L6-v2` |
| `MCP_*_SERVER_URL` | rag-engine | Addresses of the MCP tool servers |
| `NEXT_PUBLIC_API_URL` | web | Public gateway URL |

Never commit real keys. Only `.env.example` files belong in version control.

## Project structure

```
intellisearch/
├── apps/
│   ├── web/                    # Next.js frontend
│   └── gateway/                # Fastify API gateway
├── services/
│   └── rag-engine/             # FastAPI RAG + agent orchestrator
├── mcp-servers/
│   ├── knowledge-base-server/
│   └── calculator-server/
├── infra/
│   ├── docker-compose.yml
│   └── postgres/init.sql
├── scripts/
│   └── smoke.ps1               # end-to-end PowerShell checks
├── docs/
│   └── test.md                 # manual and PowerShell test guide
└── README.md
```

## API overview

| Method | Path | Description |
|---|---|---|
| POST | `/api/auth/register`, `/api/auth/login` | Create an account, get tokens |
| GET | `/api/auth/me` | Current user |
| GET, POST | `/api/workspaces` | List or create workspaces |
| POST, GET | `/api/workspaces/:id/documents` | Upload or list documents |
| DELETE | `/api/documents/:id` | Delete a document and its chunks |
| POST | `/api/workspaces/:id/chat` | Ask a question (SSE stream) |
| GET | `/health` | Liveness check |

## Testing

```powershell
# End-to-end smoke test against the running stack
./scripts/smoke.ps1

# Unit tests
cd services/rag-engine; pytest -v
cd ../../apps/gateway; npm test
```

[`docs/test.md`](docs/test.md) contains the full testing guide: PowerShell commands and manual checks covering auth, ingestion, retrieval, the agent and MCP tools, the UI, and deployment.

## Design

The interface uses a "Liquid Glass" look built from CSS `backdrop-filter` plus SVG displacement and lighting filters, with solid fallbacks for browsers without support and for users who prefer reduced transparency. The landing page uses Lenis for smooth scrolling, Framer Motion and GSAP ScrollTrigger for scroll-driven reveals, and a Three.js scene as the hero background. All motion respects `prefers-reduced-motion`.

## Deployment

The frontend deploys to Vercel. The gateway, RAG engine and MCP servers run as containers on a host such as Railway, Render or Fly.io, backed by a managed Postgres with pgvector enabled. Set secrets in the host dashboards, point `NEXT_PUBLIC_API_URL` at the deployed gateway, and verify CORS before running the production checks in `docs/test.md`.

## Future improvements

- Admin dashboard with usage statistics
- Web-search MCP server for questions outside the knowledge base
- Live connectors (Google Drive, Confluence, Slack)
- Hybrid search (BM25 + vector) with re-ranking
- Retrieval evaluation metrics (recall@k)
