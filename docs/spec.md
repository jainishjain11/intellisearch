# IntelliSearch RAG Platform — Specification

Version: 1.1
Status: Draft (living document — update as scope changes)
Changelog: v1.1 — switched LLM/embeddings to free providers with a fallback
chain; added liquid glass design system, scroll-driven animation, and hero
background sections.

## 1. Overview

IntelliSearch is an AI-native SaaS platform that lets a team upload or connect
their internal documents, then ask natural-language questions and get accurate,
cited answers. It uses a Retrieval-Augmented Generation (RAG) pipeline, an LLM
agent capable of tool use, and the Model Context Protocol (MCP) as the
standard interface between the agent and its tools.

## 2. Goals / Non-goals

### In scope (MVP)
- Upload documents (PDF, DOCX, TXT, MD) into a "workspace" (knowledge base)
- Chunk, embed, and index documents for semantic search
- Chat interface with streaming responses and source citations
- LLM agent that can call tools (knowledge-base search, web search, calculator)
  via MCP instead of hardcoded function calls
- Auth (register/login), single organization, multiple workspaces
- Admin view of indexed documents and basic usage stats
- Dockerized, deployable to a cloud host

### Out of scope (MVP) — stretch goals only
- Multi-tenant billing / payments
- Live connectors (Slack, Confluence, Google Drive sync)
- Re-ranking models, hybrid search (BM25 + vector)
- Retrieval evaluation dashboard (recall@k, etc.)
- Team roles beyond admin/member
- Mobile app

## 3. User stories

1. As a user, I can register, log in, and create a workspace.
2. As a user, I can upload a document and see its indexing status (pending → indexed).
3. As a user, I can ask a question in chat and get a streamed answer with
   citations pointing to the source document/chunk.
4. As a user, if my question needs a calculation or a web lookup, the agent
   automatically calls the right tool and includes the result in its answer.
5. As an admin, I can see all documents in my org, their status, and basic
   usage counts (queries per day, documents indexed).
6. As a user, if the knowledge base has no relevant answer, the system says
   so instead of hallucinating.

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
| Frontend | Next.js 14 (App Router), TypeScript, Tailwind CSS, shadcn/ui |
| Landing page animation | Framer Motion (scroll-linked reveals), GSAP + ScrollTrigger (pinned/parallax sequences), Lenis (smooth/inertial scroll) |
| Hero background | Three.js / React Three Fiber — animated WebGL scene (see §12) instead of a literal video file |
| UI visual style | Liquid glass design system — CSS `backdrop-filter` + SVG `feDisplacementMap`/`feSpecularLighting` (see §11) |
| API gateway | Node.js, Fastify, JWT auth |
| RAG/agent engine | Python 3.11, FastAPI, LangChain or hand-rolled orchestration |
| Tool layer | Model Context Protocol (MCP) — custom servers |
| Database | PostgreSQL 16 + pgvector extension |
| Embeddings | Self-hosted, open-source: `sentence-transformers` (`all-MiniLM-L6-v2`) — free, unlimited, no API dependency |
| LLM (primary) | Groq free tier — `openai/gpt-oss-120b` |
| LLM (fallback 1) | Google Gemini API free tier — Gemini 2.5/3.x Flash, 1M-token context, multimodal |
| LLM (fallback 2) | OpenRouter’s free-only `openrouter/free` route |
| LLM (local dev, optional) | Ollama running Llama 3.1 or DeepSeek locally — unlimited, offline, zero rate limits while developing |
| Auth | Custom JWT (access + refresh token) or Clerk |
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
│   ├── web-search-server/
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
conversations(id, workspace_id, user_id, title, created_at)
messages(id, conversation_id, role, content, citations jsonb, created_at)
```

`documents.status` ∈ `pending | indexing | indexed | failed`
`messages.role` ∈ `user | assistant | tool`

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
GET    /api/conversations/:id

GET    /api/admin/stats
GET    /api/admin/documents

GET    /health
```

## 9. RAG engine (internal, Python)

```
POST /internal/ingest        # chunk + embed + store a document
POST /internal/query         # retrieve top-k chunks for a query
POST /internal/chat          # JSON answer for API clients
POST /internal/agent/run     # run the agent loop (retrieval + tool calls + generation)
GET  /health
```

### Ingestion pipeline
1. Extract text (PDF/DOCX/TXT/MD parsers)
2. Chunk: recursive character splitter, ~500 tokens per chunk, 50-token overlap
3. Embed each chunk
4. Store chunk + embedding + metadata (document id, page number) in `chunks`
5. Update `documents.status`

### Retrieval + generation
1. Embed the user's query
2. Cosine-similarity search in pgvector, top-k = 5
3. Build a prompt with retrieved chunks + conversation history
4. Agent decides: answer directly, or call an MCP tool first
5. Stream the response back to the gateway, include citations (document + chunk ids)
6. If similarity scores are all below a threshold, respond that no relevant
   information was found — do not fabricate an answer

## 10. MCP tool servers

| Server | Tool(s) exposed | Purpose |
|---|---|---|
| `knowledge-base-server` | `search_documents(query, workspace_id)` | Wraps the retrieval step so the agent calls it like any other tool |
| `web-search-server` | `web_search(query)` | For questions outside the knowledge base |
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

## 11. Liquid glass design system

The UI uses Apple's "Liquid Glass" visual language — translucent, refractive
panels with specular highlights, rather than flat glassmorphism.

**Approach (in priority order):**
1. **Core technique — CSS + SVG (no dependency):** `backdrop-filter: blur()`
   for the frosted base, layered with an SVG filter (`feDisplacementMap` +
   `feSpecularLighting`) referenced via `filter: url(#glass)` to add the
   refractive distortion and light-edge highlight Apple's version has. This
   is dependency-free, performant, and — importantly for a resume project —
   demonstrates real CSS/SVG skill rather than "I imported a library."
2. **Optional polish — WebGL library on the hero/nav only:** a community
   library such as `ybouane/liquidglass` or `liquid-glass-js` can be applied
   to just the top navigation bar or a single hero panel for a more
   physically accurate refraction effect, without paying the WebGL
   performance cost across the whole UI. These are third-party open-source
   projects, not official Apple/Google releases — check maintenance status
   before depending on one.

**Where to apply it:** navigation bar, modal dialogs, the chat input bar,
and card surfaces on the landing page. Avoid applying heavy blur/SVG filters
to elements that repaint often (e.g. every chat message bubble) — that's
where frame drops show up.

**Accessibility:** respect `prefers-reduced-transparency` and provide a
solid-background fallback for browsers without `backdrop-filter` support
(older Firefox versions) — the UI must remain fully readable without it.

## 12. Landing page: scroll animation & hero background

Goal: an Apple `iphone-17`-style landing page — text and imagery animate in
as the user scrolls, plus a moving abstract background behind the hero.

### Scroll-driven reveals
- **Framer Motion** (`useScroll` + `useTransform`) for simple fade/slide-in
  reveals as sections enter the viewport
- **GSAP + ScrollTrigger** for anything more choreographed — pinned
  sections, text that scrubs in sync with scroll position, image sequences
  that "play" as you scroll (the actual technique Apple's product pages use)
- **Lenis** for smooth, inertial scrolling so the whole page feels less
  like default browser scroll and more like the reference sites

### Hero background ("the video" effect)
Sites like the referenced Dribbble shot are almost never playing a literal
video file — they're rendering an animated WebGL/Three.js scene (particles,
gradient blobs, a slowly rotating abstract 3D form). Recommended approach:

1. **Primary (recommended):** build a small Three.js / React Three Fiber
   scene — e.g. glowing nodes connecting and pulsing, visually evoking
   "documents becoming searchable knowledge." Zero recurring cost, loops
   seamlessly, tiny asset size, and it's a stronger engineering story than
   an embedded mp4.
2. **Alternative — literal AI-generated clip:** generate one still frame
   with Nano Banana (Google's free-tier image model — note it does **not**
   generate video), then animate that frame into a short clip with Veo 3.1
   or Gemini Omni Flash, or a free-trial tool (Pika, Runway, Kling). This is
   a **one-time asset-creation cost** — you generate it once during
   development and host the resulting file as a static asset forever after,
   unlike the chat LLM calls which recur per user query. Budget a few
   dollars (or free trial credits) if you go this route.

Either way: the clip/scene must autoplay muted, loop seamlessly, and respect
`prefers-reduced-motion` (pause or fall back to a static image for users who
've opted out of motion).

## 13. Non-functional requirements

- Chat responses stream token-by-token (perceived latency < 1s to first token)
- Passwords hashed (bcrypt/argon2), JWT access token (short-lived) + refresh token
- Max upload size: 20 MB per file; supported types: pdf, docx, txt, md
- Basic rate limiting on `/api/*` (e.g. 60 req/min per user)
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
LLM_PROVIDER_ORDER=groq,gemini,openrouter
GROQ_API_KEY=
GEMINI_API_KEY=
OPENROUTER_API_KEY=
EMBEDDING_MODE=local
EMBEDDING_MODEL=all-MiniLM-L6-v2
MCP_KB_SERVER_URL=
MCP_WEBSEARCH_SERVER_URL=
MCP_CALCULATOR_SERVER_URL=

# web
NEXT_PUBLIC_API_URL=http://localhost:4000
```

## 15. Success criteria (MVP "done")

- A user can upload a PDF and, within a few minutes, ask a question about its
  contents and get a correct, cited answer
- A math or "what's the current X" question correctly triggers the
  calculator/web-search tool instead of the knowledge base
- The whole stack runs via a single `docker compose up`
- The project is deployed and reachable at a public URL
- The landing page renders the liquid glass UI, scroll-triggered reveals,
  and the animated hero background at a stable frame rate on a mid-range
  laptop, and degrades gracefully (reduced motion / no WebGL) rather than
  breaking
- README documents setup, architecture, and a demo walkthrough
