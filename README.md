# IntelliSearch RAG Platform

See the [specification](docs/spec.md), [sprint plan](docs/todo.md), and [acceptance checks](docs/test.md).
For public hosting, see the [deployment guide](docs/deployment.md).

To start the local scaffold with Docker Compose 2.24 or newer, run from the repository root:

```powershell
docker compose -f infra/docker-compose.yml up --build -d
```

Open the web app at http://localhost:3000. The gateway listens on port 4000. PostgreSQL and the RAG engine are accessible through the Compose network. Service-specific `.env` files can override the checked-in templates.

Set a random secret of at least 32 bytes as `JWT_SECRET` in `apps/gateway/.env`.
Put your provider keys in `services/rag-engine/.env`. The first upload may take
longer while the RAG engine downloads the local embedding model.

The browser streams cited answers from the gateway. The gateway also serves
JSON answers for API clients. The calculator and knowledge base communicate
with the RAG engine over MCP inside the Compose network.

Run both sprint acceptance suites with `powershell -NoProfile -File scripts/smoke.ps1`.
