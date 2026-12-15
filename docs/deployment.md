# Production deployment

Use Vercel for Next.js, Render for the gateway, private Docker services, and
managed PostgreSQL, and a private Cloudflare R2 Standard bucket for uploads.
Only the web app and gateway have public endpoints. Use one RAG replica for the
in-process indexing queue.

## Hosting and cost

As of December 15, 2026, budget about **USD 53.50/month** for this Render
Blueprint before taxes, network overages, or domain fees. That includes three
USD 7 services, one USD 25 RAG service, USD 6 PostgreSQL compute and 5 GB of
database storage at USD 0.30/GB. Render free compute is limited to 512 MB,
which is below the RAG container's planned 2 GB allocation.
[Render pricing](https://render.com/pricing)

Railway Free includes a small usage allowance and Hobby starts at USD 5/month.
The four always-on services, embeddings, and database add metered CPU, RAM and
storage. Compare an observed bill before migrating.
[Railway pricing](https://docs.railway.com/pricing)

Vercel Hobby is USD 0 for eligible personal, non-commercial projects. Pro
starts at USD 20/month. R2 Standard can stay within its monthly free allowance
for light usage. Enable billing only after approving the cost.
[Vercel pricing](https://vercel.com/pricing) · [R2 pricing](https://developers.cloudflare.com/r2/pricing/)

## Setup after authorization

1. Push the verified commit to the authorized GitHub repository. Confirm the
   Build and verify workflow is green. The workflow builds only.
2. Set up HTTPS sibling domains such as `app.example.com` and
   `api.example.com`. Both must use the same registrable domain for the secure
   SameSite refresh cookie. Configure DNS using the values Vercel and Render
   show for the respective domains.
3. Create a private R2 Standard bucket and a bucket-scoped S3 credential with
   object read/write permissions, including list/head and delete for rollback.
4. Import `render.yaml` as a Render Blueprint. Supply the app origin
   `https://app.example.com` as `WEB_ORIGIN` on the gateway. Supply
   `S3_ENDPOINT_URL`, `S3_BUCKET`, `AWS_ACCESS_KEY_ID`,
   `AWS_SECRET_ACCESS_KEY` and the provider credentials only to the private
   RAG service. The Blueprint generates the signing secret and wires private
   database and service addresses. For a non-R2 S3 endpoint, set `AWS_REGION`
   to the bucket's region. Add the API custom domain on the gateway.
5. Confirm the gateway becomes healthy. It applies the additive SQL schema and
   verifies the vector dimension at startup. If the RAG service started before
   the first migration finished, manually redeploy it after the gateway is
   healthy. It validates the bucket and database before serving requests.
6. Import the same repo into Vercel with root directory `apps/web`. Set only
   `NEXT_PUBLIC_API_URL=https://api.example.com` for the public API connection.
   Add the app custom domain and build the production deployment. Keep any
   preview environments pointed at a separate staging API with a matching
   allowed origin.
7. Run the production smoke checks in [test.md](test.md#phase-11--deployment-smoke-test).
   Confirm the uploaded PDF object exists in the private bucket and that
   PostgreSQL lists the `vector` extension. After a RAG restart, confirm the
   fixture's answer and citations remain available.

New production uploads store the original object under a workspace-prefixed
key and persist its S3 reference in PostgreSQL. Temporary disk is used for
parsing only. Local Compose defaults to the existing upload volume. Existing
local data is not moved by deployment. To migrate it, back up the database and
upload volume, copy each original to its corresponding private object key,
verify object hashes, and update the storage references in a reviewed
transaction before retiring the local volume.
