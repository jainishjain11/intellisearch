# IntelliSearch RAG Platform

See the [specification](docs/spec.md), [sprint plan](docs/todo.md), and [acceptance checks](docs/test.md).

To start the local scaffold with Docker Compose 2.24 or newer, run from the repository root:

```powershell
docker compose -f infra/docker-compose.yml up --build -d
```

Open the web app at http://localhost:3000. The gateway listens on port 4000. PostgreSQL and the RAG engine are accessible through the Compose network. Service-specific `.env` files can override the checked-in templates.
