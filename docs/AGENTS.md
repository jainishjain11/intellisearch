# AGENTS.md — IntelliSearch RAG Platform

## Project
AI-native SaaS platform: users upload documents, ask questions in chat, and get
cited answers via a RAG pipeline plus an LLM agent that calls tools through MCP.

## Source of truth
- `docs/spec.md` — architecture, stack, data model, APIs. Follow it. If a deviation seems necessary, say so before making it.
- `docs/todo.md` — work is organized in sprints. Check items off as you finish them.
- `docs/test.md` — acceptance criteria (PowerShell + manual). Build so these pass.

## Stack (do not add frameworks without asking)
- Web: Next.js (App Router), TypeScript, Tailwind CSS
- Gateway: Node.js + Fastify, JWT auth
- RAG engine: Python 3.11 + FastAPI
- Tools: custom MCP servers in `mcp-servers/`
- DB: PostgreSQL + pgvector
- Embeddings: local `sentence-transformers` (`all-MiniLM-L6-v2`)
- LLMs: free tiers only, provider order Groq → Gemini → OpenRouter. Never use paid-only APIs.

## Working style
- Work a full sprint at a time. Do not stop between phases inside a sprint; stop once at the end for review.
- Get it running end to end first, polish later. Prefer simple code over clever code.
- Keep changes scoped to the current sprint. Do not start later sprints early.
- Small, clearly named commits.
- Run the relevant checks yourself before reporting done, and report what actually passed or failed.

## Hard rules
- Never commit secrets. Use `.env.example`; tell me which keys I must add to `.env`.
- The project has a zero budget. Do not enable billing or paid API usage. Public deployment and DNS changes require explicit approval.
- Internal services (rag-engine, MCP servers, postgres) must not be publicly exposed. Only the gateway and web are.
- Windows host: give shell commands in PowerShell.

## End-of-sprint report (keep it short)
1. What was built  2. What passed/failed from test.md  3. Assumptions made  4. What I must do manually
