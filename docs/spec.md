# IntelliSearch RAG Platform — Specification

## 1. Overview

IntelliSearch indexes user-uploaded documents by workspace and streams answers
with source citations. Its retrieval-augmented generation pipeline uses the
Model Context Protocol (MCP) for document search and arithmetic.

## 2. Goals / Non-goals

### In scope (MVP)
- Upload documents (PDF, DOCX, TXT, MD) into a "workspace" (knowledge base)
- Chunk, embed, and index documents for semantic search
- Chat interface with streaming responses and source citations
- MCP tools for knowledge-base search and calculation
- Auth (register/login), single organization, multiple workspaces
- Local Docker Compose setup

### Out of scope (MVP) — stretch goals only
- Multi-tenant billing / payments
- Live connectors (Slack, Confluence, Google Drive sync)
- Re-ranking models, hybrid search (BM25 + vector)
- Retrieval evaluation dashboard (recall@k, etc.)
- Team roles beyond admin/member
- Mobile app
- Web search, hosted rollout, and admin dashboard

## 3. User stories

1. As a user, I can register, log in, and create a workspace.
2. As a user, I can upload a document and see its indexing status (pending → indexed).
3. As a user, I can ask a question in chat and get a streamed answer with
   citations pointing to the source document/chunk.
4. As a user, I can ask a math question and receive the calculator result.
5. As a user, I receive an explicit no-answer response when retrieval finds no relevant source.

## 4. Architecture

```
User → Next.js frontend (:3000)
     → Node.js API gateway (:4000)  [auth, routing, rate limiting]
        → Python RAG/agent engine (:8000)  [FastAPI, internal only]
           → PostgreSQL + pgvector (:5432)  [documents, chunks, embeddings]
           → LLM API (Groq → Gemini → OpenRouter)
           → MCP tool servers (knowledge base, calculator)
```

The gateway is the only publicly exposed API. The RAG engine and MCP servers
are internal-only services reachable within the Docker network.

## 5. Tech stack

| Layer | Technology |
|---|---|
| Frontend | Next.js 16 (App Router), TypeScript, Tailwind CSS |
| Landing page animation | Framer Motion (scroll-linked reveals), GSAP + ScrollTrigger (pinned/parallax sequences), Lenis (smooth/inertial scroll) |
| Hero background | Three.js WebGL scene with a static CSS fallback |
| UI visual style | CSS `backdrop-filter` and SVG displacement |
| API gateway | Node.js, Fastify, JWT auth |
| RAG/agent engine | Python 3.11, FastAPI, and application-level orchestration |
| Tool layer | Model Context Protocol (MCP) — custom servers |
| Database | PostgreSQL 16 + pgvector extension |
| Embeddings | Local Sentence Transformers, `all-MiniLM-L6-v2` |
| LLM (primary) | Groq free tier — `openai/gpt-oss-120b` |
| LLM (fallback 1) | Google Gemini API free tier, Gemini 2.5 Flash |
| LLM (fallback 2) | OpenRouter’s free-only `openrouter/free` route |
| Auth | JWT access and refresh tokens backed by database sessions |
| File storage | Local disk (MVP) → S3-compatible bucket (deployment) |
| Containerization | Docker + Docker Compose |
| CI/CD | GitHub Actions |
| Testing | Pytest (Python), Jest (Node/TS) |

### 5.1 LLM provider strategy

All free tiers throttle or change without warning, so the RAG engine wraps
LLM calls in a small provider-abstraction layer rather than calling one
provider directly:

```
call_llm(messages, tools) 
  → try Groq
    → on 401/403/429/5xx or provider configuration failure, try Gemini
      → on the same failures, try OpenRouter if configured
        → on failure, return a graceful "service busy, try again" message
```

Groq and Gemini credentials are required for sprint acceptance. OpenRouter is
optional. Return a clear service-unavailable error if the configured providers
are exhausted. Other malformed requests do not trigger provider fallback.

## 6. Repository structure

```
intellisearch/
├── apps/
│   ├── web/                     # Next.js frontend
│   └── gateway/                 # Node.js API gateway
├── services/
│   └── rag-engine/              # Python FastAPI RAG + agent orchestrator
├── mcp-servers/
│   ├── knowledge-base-server/
│   └── calculator-server/
├── infra/
│   ├── docker-compose.yml
│   └── postgres/init.sql
├── docs/
│   ├── spec.md
│   ├── todo.md
│   └── test.md
└── README.md
```

## 7. Data model (PostgreSQL)

```sql
organizations(id, name, created_at)
users(id, org_id, email, password_hash, name, role, created_at)
workspaces(id, org_id, owner_id, name, created_at)
sessions(id, user_id, expires_at)
documents(id, workspace_id, filename, storage_path, status, uploaded_by, created_at)
chunks(id, document_id, content, embedding vector(384), chunk_index, metadata jsonb)
```

`documents.status` ∈ `pending | indexing | indexed | failed`

`all-MiniLM-L6-v2` produces 384-dimensional vectors. Use that dimension in
schema and migrations, query vectors, and embedding validation.

The local app uses one organization. Document, retrieval, and workspace
requests are restricted to the workspace owner.

## 8. API surface (gateway, public)

```
POST   /api/auth/register
POST   /api/auth/login
POST   /api/auth/refresh
POST   /api/auth/logout
GET    /api/auth/me

GET    /api/workspaces
POST   /api/workspaces

POST   /api/workspaces/:id/documents      (multipart upload)
GET    /api/workspaces/:id/documents
DELETE /api/documents/:id

POST   /api/workspaces/:id/chat           (streamed response, SSE)

GET    /health
```

## 9. RAG engine (internal, Python)

```
POST /internal/ingest        # chunk + embed + store a document
POST /internal/query         # retrieve top-k chunks for a query
POST /internal/chat          # JSON answer for API clients
POST /internal/agent/run     # run the agent loop (retrieval + tool calls + generation)
DELETE /internal/documents/:id
GET  /health
```

### Ingestion pipeline
1. Extract text (PDF/DOCX/TXT/MD parsers)
2. Split into token windows of up to 500 tokens with 50-token overlap
3. Embed each chunk
4. Store chunk + embedding + metadata (document id, page number) in `chunks`
5. Update `documents.status`

### Retrieval + generation
1. Embed the user's query
2. Cosine-similarity search in pgvector, top-k = 5
3. Build a prompt with the retrieved chunks
4. Agent decides: answer directly, or call an MCP tool first
5. Stream the response back to the gateway, include citations (document + chunk ids)
6. If similarity scores are all below a threshold, respond that no relevant
   information was found — do not fabricate an answer

## 10. MCP tool servers

| Server | Tool(s) exposed | Purpose |
|---|---|---|
| `knowledge-base-server` | `search_documents(query, workspace_id)` | Wraps the retrieval step so the agent calls it like any other tool |
| `calculator-server` | `calculate(expression)` | For numeric/math questions |

Sprint 2 runs the knowledge base and calculator as separate internal services
using the MCP SDK over Streamable HTTP. The RAG engine discovers tools with
`tools/list` and invokes them with `tools/call`. The gateway authorizes the
workspace before calling the RAG engine. The agent supplies that workspace ID
to the knowledge-base tool. The web-search server is deferred.

The chat endpoint streams `token`, `citations`, and `done` events when the
client sends `Accept: text/event-stream`. A failure terminates the stream
with an `error` event carrying a user-facing message. Document answers stream
provider text after the engine validates the selected source IDs. JSON clients
can continue using the same endpoint without the SSE header.

## 11. Glass surfaces

`GlassPanel` styles the navigation, landing cards, chat composer, and workspace
dialog. CSS backdrop blur adds depth and an SVG displacement filter draws the
edge. Browsers without backdrop blur and users who request reduced
transparency get a solid surface.

## 12. Landing animation

Lenis controls smooth scrolling, Framer Motion reveals sections on entry, and
GSAP ScrollTrigger animates the citation example on desktop. Three.js renders
the hero network and pauses when it leaves the viewport or the tab is hidden.
Reduced-motion preferences and missing WebGL support use the static CSS hero.
## 13. Non-functional requirements

- Chat responses stream answer tokens and emit citation and completion events
- Passwords are hashed with bcrypt and sessions use access and refresh JWTs
- Max upload size: 20 MB per file; supported types: pdf, docx, txt, md
- IP-based rate limits on API routes, including 60 requests per minute on chat
- All internal services unreachable from outside the Docker network
- Structured logging (JSON) on gateway and RAG engine
- `.env.example` provided; no secrets committed to git

## 14. Environment variables (reference)

```
# gateway
PORT=4000
JWT_SECRET=
DATABASE_URL=postgresql://user:pass@postgres:5432/intellisearch
RAG_ENGINE_URL=http://rag-engine:8000

# rag-engine
PORT=8000
DATABASE_URL=postgresql://user:pass@postgres:5432/intellisearch
GROQ_API_KEY=
GEMINI_API_KEY=
OPENROUTER_API_KEY=
EMBEDDING_MODEL=all-MiniLM-L6-v2
MCP_KB_SERVER_URL=
MCP_CALCULATOR_SERVER_URL=

# web
NEXT_PUBLIC_API_URL=http://localhost:4000
```

## 15. Success criteria (MVP "done")

- A user can upload a PDF and, within a few minutes, ask a question about its
  contents and get a correct, cited answer
- A math question correctly triggers the calculator
- The whole stack runs via a single `docker compose up`
- The landing page renders the liquid glass UI, scroll-triggered reveals,
  and the animated hero background at a stable frame rate on a mid-range
  laptop, and degrades gracefully (reduced motion / no WebGL) rather than
  breaking
- README documents setup, architecture, and a demo walkthrough
