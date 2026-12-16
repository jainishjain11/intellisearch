# Zero-budget hosting

Local Docker Compose is the verified reference. It runs the web app, gateway, RAG engine, two private MCP servers, PostgreSQL with pgvector, and persistent volumes on an existing machine. The repository includes no paid provisioning blueprint. Only the browser and gateway need external ingress for a hosted demo.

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

The existing refresh cookie is `HttpOnly` and `SameSite=Strict`. Use one HTTPS origin or same-site HTTPS sibling origins for the web and API. Two unrelated provider subdomains can break browser session refresh. A same-origin proxy must preserve SSE, cookie headers, and multipart uploads up to the application's 20 MB limit.

For a private self-hosted setup, keep PostgreSQL, RAG, and MCP ports on the internal Docker network. Use one RAG replica and persistent storage. Set `WEB_ORIGIN`, `COOKIE_SECURE=true`, `JWT_SECRET` and private service/database URLs on the gateway. Set `APP_ENV=production` and configure the RAG engine with a private S3-compatible endpoint, bucket, region and credential from your chosen host. The production frontend build requires an HTTPS `NEXT_PUBLIC_API_URL`. This is the only public application setting.

The full hosted system is currently unverified. If a compatible target becomes available, use the [production checks](test.md#phase-11--deployment-smoke-test) to verify HTTPS, secure session refresh, upload persistence, citations, and SSE.