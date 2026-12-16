import asyncio
import os
import subprocess
from contextlib import AsyncExitStack, asynccontextmanager

import uvicorn
from starlette.applications import Starlette
from starlette.routing import Mount

from app import app as rag
from render_calculator import server as calculator
from render_knowledge import server as knowledge


knowledge_app = knowledge.streamable_http_app()
calculator_app = calculator.streamable_http_app()


@asynccontextmanager
async def lifespan(_app):
    async with AsyncExitStack() as stack:
        await stack.enter_async_context(rag.router.lifespan_context(rag))
        await stack.enter_async_context(knowledge.session_manager.run())
        await stack.enter_async_context(calculator.session_manager.run())
        yield


async def run():
    gateway_keys = ("APP_ENV", "COOKIE_SECURE", "DATABASE_SCHEMA", "DATABASE_URL", "JWT_SECRET",
                    "PATH", "PORT", "RAG_ENGINE_URL", "REQUIRE_RAG_READY", "WEB_ORIGIN")
    gateway_env = {key: os.environ[key] for key in gateway_keys if key in os.environ}
    gateway_env.setdefault("PORT", "10000")
    gateway = subprocess.Popen(["node", "index.js"], cwd="/app/gateway", env=gateway_env)
    try:
        async with asyncio.timeout(30):
            while gateway.poll() is None:
                try:
                    _, writer = await asyncio.open_connection("127.0.0.1", int(gateway_env["PORT"]))
                except OSError:
                    await asyncio.sleep(.25)
                    continue
                writer.close()
                await writer.wait_closed()
                break
            else:
                raise RuntimeError("Gateway exited during startup")
        app = Starlette(routes=[
            Mount("/knowledge", app=knowledge_app),
            Mount("/calculator", app=calculator_app),
            Mount("/", app=rag),
        ], lifespan=lifespan)
        server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=8000))

        async def watch_gateway():
            while gateway.poll() is None:
                await asyncio.sleep(.5)
            server.should_exit = True

        watcher = asyncio.create_task(watch_gateway())
        try:
            await server.serve()
        finally:
            watcher.cancel()
        if not server.started or gateway.poll() is not None:
            raise RuntimeError("Backend service stopped unexpectedly")
    finally:
        if gateway.poll() is None:
            gateway.terminate()
            gateway.wait(timeout=5)


if __name__ == "__main__":
    asyncio.run(run())
