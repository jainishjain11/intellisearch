# IntelliSearch RAG Platform — Manual test guide (test.md)

Run these checks phase by phase, right after finishing the matching phase in
`todo.md`. Commands assume PowerShell (Windows) and the default ports from
`spec.md`: web `:3000`, gateway `:4000`, rag-engine `:8000`, postgres `:5432`.

Adjust hostnames/ports if you change them. Replace `<TOKEN>` with a real JWT
once you have one from the login step.

Run the local acceptance checks from the repository root with
`powershell -NoProfile -File scripts/smoke.ps1`. The live checks send only
synthetic smoke data and prompts to the configured providers. The
`-SkipLiveProviders` option disables credentials in the test container,
restores the normal container afterward, and exits with code 2 when the
local checks pass and provider-dependent checks were skipped. Smoke runs
create disposable accounts and documents in the local database.

For the local S3 emulator check, run this from the repository root:

```powershell
Get-Content scripts/storage-smoke.py -Raw | docker compose -f infra/docker-compose.yml run --rm --no-deps -T -e GROQ_API_KEY= -e GEMINI_API_KEY= -e OPENROUTER_API_KEY= rag-engine sh -c 'pip install --quiet --target /tmp/storage-test "moto[server]" && PYTHONPATH=/tmp/storage-test python -'
```

---

## Phase 0 — Scaffolding & environment

**Start the stack:**
```powershell
docker compose -f infra/docker-compose.yml up --build -d
docker compose -f infra/docker-compose.yml ps
```
All services should show `running`/`healthy`.

**Health checks:**
```powershell
Invoke-RestMethod -Uri "http://localhost:4000/health" -Method Get
docker compose -f infra/docker-compose.yml exec -T rag-engine python -c "from urllib.request import urlopen; print(urlopen('http://localhost:8000/health').read().decode())"
docker compose -f infra/docker-compose.yml exec -T postgres psql -U postgres -d intellisearch -c "SELECT extversion FROM pg_extension WHERE extname = 'vector';"
```
Both health checks should return `{ "status": "ok" }`. The SQL query should return one row with the installed pgvector version.

**Manual:**
- [ ] `docker compose logs -f gateway` shows no startup errors
- [ ] `docker compose logs -f rag-engine` shows no startup errors
- [ ] Visiting `http://localhost:3000` in a browser loads the frontend shell

---

## Phase 1 — Auth & workspaces

**Register a user:**
```powershell
$body = @{ email = "test@example.com"; password = "Test1234!"; name = "Test User" } | ConvertTo-Json
Invoke-RestMethod -Uri "http://localhost:4000/api/auth/register" -Method Post -Body $body -ContentType "application/json"
```

**Log in and capture the token:**
```powershell
$loginBody = @{ email = "test@example.com"; password = "Test1234!" } | ConvertTo-Json
$response = Invoke-RestMethod -Uri "http://localhost:4000/api/auth/login" -Method Post -Body $loginBody -ContentType "application/json"
$token = $response.accessToken
```

**Check the authenticated "me" endpoint:**
```powershell
Invoke-RestMethod -Uri "http://localhost:4000/api/auth/me" -Method Get -Headers @{ Authorization = "Bearer $token" }
```

**Create a workspace:**
```powershell
$wsBody = @{ name = "My First Workspace" } | ConvertTo-Json
Invoke-RestMethod -Uri "http://localhost:4000/api/workspaces" -Method Post -Body $wsBody -ContentType "application/json" -Headers @{ Authorization = "Bearer $token" }
```

**Manual:**
- [ ] Registering with an already-used email returns a clear error, not a 500
- [ ] Logging in with a wrong password is rejected
- [ ] Frontend register/login pages work and redirect correctly after login
- [ ] Refreshing the page keeps the user logged in (token persisted)

---

## Phase 2 — Document ingestion

**Upload a document** (replace `<WORKSPACE_ID>` with the id from the previous step):
```powershell
Invoke-RestMethod -Uri "http://localhost:4000/api/workspaces/<WORKSPACE_ID>/documents" `
  -Method Post `
  -Headers @{ Authorization = "Bearer $token" } `
  -Form @{ file = Get-Item "C:\path\to\test-document.pdf" }
```

**Check document status:**
```powershell
Invoke-RestMethod -Uri "http://localhost:4000/api/workspaces/<WORKSPACE_ID>/documents" -Method Get -Headers @{ Authorization = "Bearer $token" }
```
Confirm status moves from `pending` → `indexing` → `indexed` on repeated calls.

**Check chunks landed in the database:**
```powershell
docker compose -f infra/docker-compose.yml exec -T postgres psql -U postgres -d intellisearch -c "SELECT count(*) FROM chunks;"
docker compose -f infra/docker-compose.yml exec -T postgres psql -U postgres -d intellisearch -c "\dx"
```
The `\dx` output must list `vector` (pgvector) as an installed extension.

**Manual:**
- [ ] Uploading a `.pdf`, `.docx`, `.txt`, and `.md` file each succeed
- [ ] Uploading an unsupported type (e.g. `.exe`) is rejected with a clear error
- [ ] Uploading a file over the size limit is rejected, not silently truncated
- [ ] Document status visibly updates in the frontend without a manual refresh

---

## Phase 3 — Retrieval & basic Q&A

**Query directly against the RAG engine (internal, for debugging):**
```powershell
$queryBody = @{ workspace_id = "<WORKSPACE_ID>"; query = "What is this document about?" } | ConvertTo-Json -Compress
$queryBody | docker compose -f infra/docker-compose.yml exec -T rag-engine python -c "import sys; from urllib.request import Request, urlopen; print(urlopen(Request('http://localhost:8000/internal/query', data=sys.stdin.buffer.read(), headers={'Content-Type': 'application/json'})).read().decode())"
```

**Ask a question through the real chat endpoint:**
```powershell
$chatBody = @{ message = "What is this document about?" } | ConvertTo-Json
Invoke-RestMethod -Uri "http://localhost:4000/api/workspaces/<WORKSPACE_ID>/chat" -Method Post -Body $chatBody -ContentType "application/json" -Headers @{ Authorization = "Bearer $token" }
```

**Manual:**
- [ ] The answer is factually correct relative to the uploaded document
- [ ] Citations shown point to the right document (open it and confirm the content matches)
- [ ] Asking something totally unrelated to any uploaded document returns an
      honest "I don't have information on that" instead of a made-up answer
- [ ] Asking a vague/ambiguous question gives a reasonable, non-broken response

---

## Phase 4 — Streaming

The smoke suite verifies multiple answer events, citations, completion,
error framing, and that disconnecting a client leaves the gateway available.

**Browser verification:**
- [ ] In the browser, tokens appear incrementally rather than all at once
- [ ] Network tab shows an `EventStream`/SSE connection, not one blocking request
- [ ] Closing the browser tab mid-stream doesn't crash the backend
      (check `docker compose logs -f rag-engine` after doing this)

---

## Phase 5 — MCP tools & agent loop

Since the LLM layer now runs on free tiers with a fallback chain
(Groq → Gemini → OpenRouter), also confirm the fallback actually works:
run the isolated fallback check in `scripts/smoke.ps1`. It overrides Groq
in a one-off container and checks the recorded provider name for a successful
Gemini response. The saved environment files are untouched.


**Ask a math question (should trigger the calculator tool, not the KB):**
```powershell
$mathBody = @{ message = "What is 4821 multiplied by 37?" } | ConvertTo-Json
Invoke-RestMethod -Uri "http://localhost:4000/api/workspaces/<WORKSPACE_ID>/chat" -Method Post -Body $mathBody -ContentType "application/json" -Headers @{ Authorization = "Bearer $token" }
```
Check the response (or backend logs) confirms `calculator-server` was invoked
and the arithmetic is correct.

**Ask a knowledge-base question (should trigger the KB tool):**
```powershell
$kbBody = @{ message = "Summarize the key points of the uploaded document." } | ConvertTo-Json
Invoke-RestMethod -Uri "http://localhost:4000/api/workspaces/<WORKSPACE_ID>/chat" -Method Post -Body $kbBody -ContentType "application/json" -Headers @{ Authorization = "Bearer $token" }
```

**Manual:**
- [ ] Backend logs show which MCP tool was called for each of the above
- [ ] An unrelated question returns the unknown response with no citations
- [ ] A stopped calculator and a paused knowledge-base server each return a
      user-facing error. After restart or unpause, the next request succeeds
- [ ] Invalid arithmetic produces a clean error message

The smoke suite temporarily stops and pauses the two local MCP containers
and restores them in cleanup blocks. Web search is deferred.

---

## Phase 6 — Liquid glass design system

Open the landing page at `/` and the application at `/workspace`. In the app,
open New workspace to exercise the modal. Tab into the form and press Escape
to verify the native dialog returns focus to its trigger.

**Manual (this is a visual/UX phase — no PowerShell commands apply):**
- [ ] Nav bar, chat input, modals, and landing cards show a frosted,
      refractive glass look (not a flat semi-transparent gray box)
- [ ] Glass panels remain legible over both light and dark background content
- [ ] Test in at least two browsers (e.g. Chrome + Firefox) — confirm the
      fallback (solid background) kicks in cleanly on a browser/version
      without `backdrop-filter` support, rather than showing broken/invisible panels
- [ ] Enable "reduce transparency" in your OS accessibility settings and
      confirm the UI switches to the solid fallback
- [ ] Resize the browser down to mobile width and confirm the glass panels
      don't clip or overflow awkwardly

## Phase 7 — Landing page: scroll animation & hero background

Check Chromium at desktop, tablet, and mobile widths. Test the CSS fallback
with WebGL disabled, and emulate reduced motion and reduced transparency
independently. The source example is the GSAP scroll-scrub sequence.

**Manual:**
- [ ] Scrolling the landing page reveals text/images progressively (not all
      visible immediately on load)
- [ ] The hero background animation plays automatically, loops seamlessly
      with no visible seam/jump, and is muted if it's a video element
- [ ] Enable "reduce motion" in your OS accessibility settings, reload the
      page, and confirm the hero animation pauses or falls back to a static
      image, and scroll-scrubbing effects are disabled
- [ ] Open Chrome DevTools → Performance tab, record while scrolling through
      the full landing page, and confirm frame rate stays close to 60fps
      without long layout-thrashing tasks

**PowerShell — run a Lighthouse performance audit:**
```powershell
npm install -g lighthouse
lighthouse http://localhost:3000 --view
```
Check the Performance score and specifically the "Cumulative Layout Shift"
and "Total Blocking Time" metrics — scroll animations are the most common
cause of regressions here.

**Manual (continued):**
- [ ] Test on a mid-range/older laptop if you have access to one — WebGL
      hero scenes that run fine on a dev machine can drop frames elsewhere
- [ ] Confirm the landing page is a separate, publicly-accessible route from
      the authenticated app (i.e. you don't need to log in to see it)

## Phase 8 — Multi-document / workspace scoping

The local smoke script tests owner-only deletion through `DELETE /api/documents/:id`
and verifies that PostgreSQL cascades removal to chunks. In the workspace,
use Delete beside an indexed or failed document and confirm the prompt.
An upload still being indexed can be deleted after indexing completes.

**Manual:**
- [ ] Upload a second, unrelated document to a second workspace
- [ ] Confirm a query in workspace A never returns citations from workspace B's documents
- [ ] Delete a document, then confirm its chunks no longer appear in retrieval
      (re-run the `SELECT count(*) FROM chunks` query above before/after to confirm the drop)

---

## Phase 9 — Admin dashboard

```powershell
Invoke-RestMethod -Uri "http://localhost:4000/api/admin/stats" -Method Get -Headers @{ Authorization = "Bearer $token" }
Invoke-RestMethod -Uri "http://localhost:4000/api/admin/documents" -Method Get -Headers @{ Authorization = "Bearer $token" }
```

**Manual:**
- [ ] Admin page in the frontend renders document count, query count, and per-document status
- [ ] A non-admin user cannot access admin endpoints (should get 403, test by
      logging in as a regular user and repeating the calls above)

---

## Phase 10 — Hardening

```powershell
npm --prefix apps/gateway test
docker compose -f infra/docker-compose.yml run --rm --no-deps rag-engine sh -c 'pip install pytest && python -m pytest -q'
```

**Manual:**
- [ ] Send 100+ rapid requests to `/api/workspaces/<id>/chat` and confirm rate limiting kicks in (429 response) rather than the server falling over
- [ ] Use an expired/invalid token on any protected endpoint and confirm a clean 401
- [ ] Submit an empty chat message and confirm a clear validation error, not a crash

---

## Phase 11 — Deployment smoke test

After following [deployment setup](deployment.md), run with a synthetic PDF and
a known answer that appears in it:

```powershell
.\scripts\production-smoke.ps1 -WebUrl https://app.example.com -ApiUrl https://api.example.com -TestPdf .\fixture.pdf -Question "What is the evacuation code?" -ExpectedAnswer "cobalt kestrel"
```

Use the same browser to verify session refresh on the sibling HTTPS origins.
In the provider consoles confirm the uploaded fixture object exists in the
private R2 bucket and check `SELECT extname FROM pg_extension WHERE extname='vector';`
from the managed database. This leaves the synthetic smoke account and fixture
in production for inspection.

Once deployed, replace `http://localhost:4000` with your production gateway
URL and rerun the Phase 0–3 checks against it. Additionally:

```powershell
Invoke-RestMethod -Uri "https://<your-production-domain>/health" -Method Get
```

**Manual:**
- [ ] Production URL loads over HTTPS with a valid certificate
- [ ] Uploading and querying a document works end-to-end against production, not just localhost
- [ ] Environment variables/secrets are set on the host, not committed to git
      (double-check `.env` is in `.gitignore`)
- [ ] Check hosting provider's logs/dashboard for errors after a few real test queries
- [ ] Confirm CORS is configured so the deployed frontend can actually reach the deployed gateway

---

## Phase 12 — Final walkthrough

- [ ] README renders correctly on GitHub (check images/links)
- [ ] A person with no context can follow the README and get the project running locally
- [x] The [demo walkthrough](screenshots/walkthrough.webm) covers the landing
      page, upload and indexing, a cited knowledge-base answer, and a calculator
      answer. Admin is deferred.
