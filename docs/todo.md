# IntelliSearch RAG Platform — Fast build plan (todo.md)

Built in SPRINTS, not one phase at a time. Phase numbers below still map to
`test.md` and `spec.md`, so the acceptance tests don't change.

Rules for the agent:
- Finish a whole sprint, then stop once for review. Don't pause between phases inside a sprint.
- Working beats perfect. Get the thing running end to end, polish later.
- Anything marked DEFER is out of scope unless the sprint review says otherwise.

Priority key: 🔴 critical · 🟡 important · 🟢 optional

---

## Sprint 1 — Working RAG core, end to end 🔴  (test.md Phases 0–3)
Goal: log in, upload a PDF, ask a question, get a cited answer. UI can be plain.
- [x] Phase 0: scaffold and verify the full Compose stack
  - [x] Repository directories and starter apps match the scaffold in spec §6
  - [x] Compose defines web, gateway, RAG engine, and PostgreSQL 16 with pgvector
  - [x] All apps have environment templates, with the three LLM key names in the RAG engine template
  - [x] Gateway and RAG engine health endpoints return HTTP 200 when started locally
  - [x] Next.js starter page returns HTTP 200 when started locally
  - [x] Build and start the Compose stack, verify frontend and both health endpoints in Compose, and confirm pgvector is installed
- [x] Phase 1: register/login/me (JWT), workspace create/list, minimal login page + protected route
- [x] Phase 2: upload (type/size validation), text extraction, chunking, local embeddings (`all-MiniLM-L6-v2`), store in `chunks`, status tracking
- [x] Phase 3: top-k retrieval, LLM provider chain (Groq → Gemini → OpenRouter), answer with citations, "no relevant info" fallback
  - [x] Top-k retrieval, workspace isolation, and honest fallback for unrelated and empty-workspace questions
  - [x] Provider routing and citation validation with simulated HTTP responses
  - [x] Live OpenRouter fallback and cited PDF answer with the expected document and chunk IDs
  - [x] Live Groq generation and invalid-Groq → Gemini fallback
- [x] Bare chat page: upload box, question box, answer + citations (non-streaming)
- [x] `scripts/smoke.ps1`: PowerShell script that runs the test.md Phase 0–3 commands in one go
  - [x] Script runs local acceptance checks in sequence
  - [x] Full run exits successfully with live checks enabled

## Sprint 2 — Agent + MCP 🔴  (test.md Phases 4–5)
Goal: the agent picks between knowledge base and tools via MCP. This is the resume differentiator.
- [x] `knowledge-base-server` and `calculator-server` as MCP servers
- [x] Agent loop: decide tool call vs direct answer, log which tool was used
- [x] Verify: math question → calculator, document question → knowledge base
- [x] Verify workspace isolation, honest no-answer behavior, and recovery after tool errors or outages
- [x] Streaming responses (SSE) in gateway and chat UI, including citations, error and completion events, and disconnect handling
- [x] Full Sprint 1–2 smoke script passes with live provider checks
- `web-search-server` — deferred from Sprint 2

## Sprint 3 — Get it live early 🔴  (test.md Phase 11, pulled forward)
Goal: a public URL running the Sprint 1–2 app. Later sprints just redeploy.
- [ ] Production env vars/secrets set on hosts (never committed)
- [ ] Frontend on Vercel, backend services on Railway/Render/Fly.io, managed Postgres with pgvector
- [x] S3 storage implementation verified locally with object round-trip, database persistence, indexing, and scoped retrieval
- [ ] Provision the private production object-storage bucket and verify uploaded objects on the hosted service
- [ ] CORS and API URL verified; run smoke test against production
- [x] GitHub Actions build-on-push workflow configured and build commands exercised locally
- [ ] Verify the workflow on a GitHub push

## Sprint 4 — Look and feel 🟡  (test.md Phases 6–7)
Can start in parallel with Sprints 1–3 as a separate task/worktree touching only the landing page and shared UI components.
- [x] `GlassPanel` component (CSS backdrop-filter + SVG displacement), solid fallback, reduced-transparency support
- [x] Landing page: Lenis smooth scroll, Framer Motion reveals, GSAP ScrollTrigger for one showpiece sequence
- [x] Three.js hero background (nodes/particles motif), reduced-motion and WebGL fallbacks
- [x] Apply glass styling to nav, chat input, modals
- [x] Verify responsive layouts, modal keyboard access, document upload and cited SSE in Chromium
- [ ] Cross-browser and representative laptop performance checks
- Third-party WebGL glass library deferred

## Sprint 5 — Harden and ship 🟡  (test.md Phases 8, 10, 12)
- [x] Workspace-scoped retrieval verified across populated workspaces, and owner-only document deletion removes originals and cascades to chunks (Phase 8)
- [x] Rate limiting, bad-file, empty-query and expired-token handling verified with pytest, Jest, and local smoke tests (Phase 10)
- [x] README with architecture diagram, screenshots, and local demo recording (Phase 12)
- [ ] Redeploy and re-run production smoke test
- Admin dashboard (Phase 9) — deferred

Production redeploy and smoke verification require an authorized hosted target.

---

## If you must cut scope, protect in this order
1. Sprint 1 (the RAG loop is the project)
2. Sprint 2 (agent + MCP is what sets it apart from tutorial projects)
3. Sprint 3 (a live link beats a repo)
4. Sprint 5 hardening
5. Sprint 4 visuals. High demo impact, but a polished landing page in front of a weak core won't survive interview questions.
