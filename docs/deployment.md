# Zero-budget hosting

Local Docker Compose is the verified reference. It runs the web app, gateway, RAG engine, two private MCP servers, PostgreSQL with pgvector, and persistent volumes on an existing machine. The hosted option below uses one Render Free service and keeps the RAG and MCP endpoints on that service's loopback interface.

## Free options

Provider limits checked December 16, 2026. Recheck terms and quotas before using an option.

| Component | Option and constraints |
|---|---|
| Frontend and HTTPS | Vercel Hobby offers an HTTPS `vercel.app` address for personal, non-commercial projects. Usage is capped. Host the Next.js project from `apps/web` and budget for the API separately. [Vercel Hobby](https://vercel.com/docs/plans/hobby) |
| Backend | Render Free web services sleep after 15 idle minutes, have ephemeral disk, and share 750 free instance-hours per workspace per month. The free web tier cannot receive private network traffic. Its small memory limit and networking are a poor fit for the separate private MCP services and CPU embedding model in this repository. [Render Free](https://render.com/docs/free) · [Render pricing](https://render.com/pricing) |
| PostgreSQL | Neon Free supports pgvector and currently lists 1 GB storage, 100 compute-unit hours, and 5 GB public transfer per project. Compute scales to zero when idle. Render Free PostgreSQL has 1 GB and expires after 30 days. [Neon plans](https://neon.com/docs/introduction/plans) · [Neon pgvector](https://neon.com/docs/extensions/pgvector) · [Render Free](https://render.com/docs/free) |
| Object storage | Local volumes are the simplest option. Cloudflare R2 Standard includes 10 GB-months, one million Class A and ten million Class B operations monthly. R2 is usage-billed beyond the allowance, so it is unsuitable for a strict zero-cost guarantee without an enforceable cap. [R2 pricing](https://developers.cloudflare.com/r2/pricing/) |
| CI | Standard GitHub Actions runners are free for public repositories. Private repositories have included quotas and billing rules. This workflow builds and tests without cloud credentials or deployment. [GitHub Actions billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions) |
| Temporary HTTPS sharing | Cloudflare Quick Tunnels issue a temporary `trycloudflare.com` address without a paid domain. They do not support SSE, so they cannot serve the complete chat workflow. [Quick Tunnels](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/) |

## Deployment boundaries

### Supabase, Render, then Vercel

1. Create a Free Supabase project. In its SQL Editor, run:

   ```sql
   create schema if not exists intellisearch;
   revoke all on schema intellisearch from public, anon, authenticated;
   create extension if not exists vector with schema extensions;
   ```

   Keep `intellisearch` out of the Data API exposed schemas. Render creates the tables in that schema on startup. From Connect, copy the **Session pooler** connection string, supply the database password, and use TLS (`sslmode=require`). [Supabase database connections](https://supabase.com/docs/guides/database/connecting-to-postgres)

2. In Supabase Storage, create a **private** bucket such as `intellisearch-documents`. Enable the S3 protocol, generate server-only credentials, and copy the S3 endpoint and region. [Supabase S3 authentication](https://supabase.com/docs/guides/storage/s3/authentication)

3. In Render, import the repository as a Blueprint or create a **Free Docker Web Service** using `infra/render/Dockerfile` and root build context `.`. Set health path `/health`. The Blueprint generates `JWT_SECRET`. For manual setup use a random secret of at least 32 bytes. Enter these settings in Render:

   | Variable | Value |
   |---|---|
   | `WEB_ORIGIN` | The final Vercel HTTPS origin, without a trailing slash |
   | `DATABASE_URL` | The Supabase Session pooler connection string with TLS |
   | `S3_ENDPOINT_URL`, `AWS_REGION` | Supabase Storage S3 endpoint and region |
   | `S3_BUCKET` | Private bucket name |
   | `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | Supabase S3 credentials |
   | `GROQ_API_KEY` | Key with paid usage disabled |

   `GEMINI_API_KEY` and `OPENROUTER_API_KEY` can be added in Render for free-tier fallback. Use Render's `onrender.com` origin when it reports healthy.

4. In Vercel, set the Root Directory to `apps/web` and set **`API_PROXY_ORIGIN`** to the Render HTTPS origin without a trailing slash. Deploy the commit containing the proxy configuration. Auth and chat requests go through the Vercel origin. Uploads go directly to Render with the access token so Vercel's request-body cap does not limit document uploads. Do not put the database, storage, or model credentials in Vercel. [Vercel external rewrites](https://vercel.com/docs/routing/rewrites)

5. Verify the live stack on the Vercel URL. Register, create a workspace, upload a synthetic PDF, confirm indexing and a cited answer, refresh to check the session, and ask a calculator question. In Supabase verify the private object and corresponding indexed chunks. Render Free can sleep, and Supabase free quotas and availability vary.

The bundled image passed local tests for secure session cookies, upload CORS, indexing, document and calculator tools, streamed citations, and deletion. It peaked at about 191 MiB inside a Docker container limited to 512 MiB while handling the synthetic fixture. This measured one local workload. Live Render, Vercel, and Supabase behavior still needs verification on the deployed URLs.

The refresh cookie is `HttpOnly` and `SameSite=Strict`. A same-origin proxy must preserve SSE and cookie headers. The Vercel proxy configuration routes multipart uploads directly to the gateway.

For a private self-hosted setup, keep PostgreSQL, RAG, and MCP ports on the internal Docker network. Use one RAG replica and persistent storage. Set `WEB_ORIGIN`, `COOKIE_SECURE=true`, `JWT_SECRET` and private service/database URLs on the gateway. Set `APP_ENV=production` and configure the RAG engine with a private S3-compatible endpoint, bucket, region and credential. A separate frontend can use `API_PROXY_ORIGIN` or an HTTPS `NEXT_PUBLIC_API_URL` when the browser origins are already same-site.

The full hosted system is currently unverified. If a compatible target becomes available, use the [production checks](test.md#phase-11--deployment-smoke-test) to verify HTTPS, secure session refresh, upload persistence, citations, and SSE.
