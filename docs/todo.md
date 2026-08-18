# IntelliSearch RAG Platform — Build plan (todo.md)

Work through phases in order. Each phase should end in a working, testable
state — don't move to the next phase until the current one's items in
`test.md` pass. Check off items as they're completed.

Priority key: 🔴 critical (core differentiator / blocks everything after it)
· 🟡 important · 🟢 nice-to-have / can slip

---

## Phase 0 — Project scaffolding 🔴
- [x] Create repo structure (`apps/web`, `apps/gateway`, `services/rag-engine`, `mcp-servers/*`, `infra/`, `docs/`)
- [x] Initialize Next.js app in `apps/web`
- [x] Initialize Node.js (Fastify) app in `apps/gateway`
- [x] Initialize Python (FastAPI) app in `services/rag-engine`
- [x] Add `.env.example` files for each service (include `GROQ_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY`)
- [x] Add `docker-compose.yml` with postgres, gateway, rag-engine, web services
- [x] Add pgvector extension to postgres init script
- [ ] Confirm `docker compose up --build` starts all services and each `/health` responds

## Phase 1 — Auth & core data model 🔴
- [ ] Create DB schema/migrations (organizations, users, workspaces)
- [ ] Implement register/login/logout (JWT access + refresh tokens)
- [ ] Implement `GET /api/auth/me`
- [ ] Implement workspace create/list endpoints
- [ ] Basic frontend: register/login pages, protected route wrapper

## Phase 2 — Document ingestion pipeline 🔴
- [ ] Document upload endpoint (multipart, size/type validation)
- [ ] Text extraction for PDF/DOCX/TXT/MD
- [ ] Chunking (recursive splitter, ~500 tokens, 50 overlap)
- [ ] Local embedding generation (`sentence-transformers`, `all-MiniLM-L6-v2`) + storage in `chunks` table
- [ ] Document status tracking (pending → indexing → indexed/failed)
- [ ] Frontend: upload UI + status indicator per document

## Phase 3 — RAG retrieval + basic Q&A (no agent/tools yet) 🔴
- [ ] `POST /internal/query`: embed query, cosine similarity search, return top-k chunks
- [ ] LLM provider abstraction layer (Groq primary → Gemini → OpenRouter fallback chain)
- [ ] Basic generation: stuff retrieved chunks into prompt, call LLM, return answer
- [ ] Citations returned alongside the answer (document id, chunk id)
- [ ] "No relevant info found" fallback when similarity scores are low
- [ ] Frontend: chat UI (non-streaming first pass), show citations under each answer

## Phase 4 — Streaming responses 🟡
- [ ] Convert `/internal/agent/run` and gateway chat endpoint to stream (SSE)
- [ ] Frontend: render streamed tokens incrementally

## Phase 5 — MCP tool layer + agent loop 🔴
- [ ] Build `knowledge-base-server` (wraps Phase 3 retrieval as an MCP tool)
- [ ] Build `calculator-server`
- [ ] Build `web-search-server`
- [ ] Implement agent orchestration loop: decide tool-call vs direct answer
- [ ] Verify a math question triggers `calculator-server`, not the knowledge base
- [ ] Verify a knowledge question triggers `knowledge-base-server`

## Phase 6 — Liquid glass design system 🟡
- [ ] Build a reusable `GlassPanel` component: `backdrop-filter` blur + SVG
      `feDisplacementMap`/`feSpecularLighting` filter for the refractive edge
- [ ] Apply it to nav bar, chat input bar, modals, and landing-page cards
- [ ] Add solid-background fallback for browsers without `backdrop-filter` support
- [ ] Respect `prefers-reduced-transparency`
- [ ] (Optional) evaluate a WebGL glass library (e.g. `liquidglass`,
      `liquid-glass-js`) for the hero nav only, if the CSS version isn't
      convincing enough visually

## Phase 7 — Landing page: scroll animation & hero background 🟡
- [ ] Build the Three.js/React Three Fiber hero background scene (nodes/particles motif)
- [ ] Wire up Lenis for smooth scrolling on the landing page
- [ ] Framer Motion fade/slide reveals for section content on scroll
- [ ] GSAP + ScrollTrigger for any pinned/scrubbed sequences (e.g. a feature
      walkthrough that animates as you scroll, iPhone-page style)
- [ ] Respect `prefers-reduced-motion` (pause hero animation, disable scroll-scrub)
- [ ] Performance pass: confirm no jank on a mid-range laptop (see `test.md`)

## Phase 8 — Workspaces & multi-document support 🟡
- [ ] Multiple documents per workspace, scoped retrieval per workspace
- [ ] Delete document (cascade delete its chunks)
- [ ] Conversation history persisted per workspace/user

## Phase 9 — Admin dashboard 🟡
- [ ] `GET /api/admin/stats` (doc count, query count, users)
- [ ] `GET /api/admin/documents` (all docs + status across org)
- [ ] Frontend: simple admin page rendering the above

## Phase 10 — Testing & hardening 🟡
- [ ] Pytest coverage for ingestion + retrieval logic
- [ ] Jest coverage for gateway auth logic
- [ ] Rate limiting on `/api/*`
- [ ] Error handling: bad file type, oversized file, empty query, expired token
- [ ] Run through all of `test.md` manually end-to-end

## Phase 11 — Deployment 🔴
- [ ] Move file storage from local disk to S3-compatible bucket
- [ ] Set production env vars / secrets on host (LLM API keys, JWT secret, DB URL)
- [ ] Deploy frontend (Vercel)
- [ ] Deploy gateway + rag-engine + mcp-servers (Railway/Render/Fly.io)
- [ ] Deploy managed Postgres with pgvector enabled
- [ ] Point frontend at production API URL, confirm CORS works
- [ ] Run production smoke tests (see `test.md`)

## Phase 12 — Polish & documentation 🟢
- [ ] Write README (setup, architecture diagram, screenshots)
- [ ] Record a short demo walkthrough (for portfolio use)
- [ ] Clean up unused code, add code comments where non-obvious
- [ ] Final pass on UI (empty states, loading states, error toasts)

---

## Most important phases (if you have to cut scope)

If time runs short, these are the phases that actually make this a strong
resume project — everything else is supporting cast:

1. **Phase 2 (ingestion) + Phase 3 (retrieval)** — this is the "RAG" in the
   project name. Without a working ingest → embed → retrieve → cite loop,
   there's no project.
2. **Phase 5 (MCP + agent loop)** — this is what makes the project stand out
   from a thousand other "RAG chatbot" tutorials on GitHub. It's also the
   hardest to fake in an interview if you skip it — so it's worth the time.
3. **Phase 11 (deployment)** — you said you want this live; an undeployed
   project is much less convincing in a portfolio than a link that works.
4. **Phase 1 (auth)** — not glamorous, but everything after it depends on it
   working correctly.

**A note on Phases 6 and 7 (liquid glass UI, scroll animation, hero
background):** these will make your demo *look* dramatically more
impressive, and that's genuinely worth having — a live, polished link gets
more attention than a plain Bootstrap-looking one. But be honest with
yourself about sequencing: if you're short on time, finish Phases 2, 3, and
5 first. A gorgeous landing page in front of a broken or shallow RAG pipeline
will not survive five minutes of interview questions, but a working RAG/MCP
core with a plainer UI will. Treat 6 and 7 as high-value polish to do once
the substance is solid, not before it.

Phases 8, 9, and 12 are genuinely optional polish — do them if you have
runway left, skip or trim them if you don't.
