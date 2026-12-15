"""Verify provider routing and citation validation without network access."""

import asyncio
import os
from unittest.mock import patch

import httpx

import providers


async def main():
    client_type = httpx.AsyncClient
    messages = [{"role": "user", "content": "Reply with OK"}]
    provider_names = ["groq", "gemini", "openrouter"]
    config = {f"{name.upper()}_API_KEY": "mock-transport-only" for name in provider_names}

    async def run(statuses, expected, gemini_invalid=False):
        requests = []

        def respond(request):
            index = next(i for i, (_, url, _) in enumerate(providers.PROVIDERS) if url == str(request.url))
            requests.append(provider_names[index])
            if index == 1 and gemini_invalid:
                return httpx.Response(400, json=[{"error": {
                    "status": "INVALID_ARGUMENT", "message": "Please provide an active API key."
                }}])
            return httpx.Response(statuses[index], json={
                "choices": [{"message": {"content": "OK"}}]
            })

        transport = httpx.MockTransport(respond)
        with patch.dict(os.environ, config, clear=True), patch.object(
            providers.httpx, "AsyncClient",
            side_effect=lambda **kwargs: client_type(transport=transport, **kwargs),
        ):
            if expected is None:
                try:
                    await providers.complete(messages)
                except providers.ProviderUnavailable:
                    pass
                else:
                    raise AssertionError("Expected provider failure")
            else:
                assert await providers.complete(messages) == expected
        return requests

    assert await run([200, 200, 200], "OK") == ["groq"]
    assert await run([401, 200, 200], "OK") == ["groq", "gemini"]
    assert await run([429, 503, 200], "OK") == provider_names
    assert await run([401, 400, 200], "OK", gemini_invalid=True) == provider_names
    assert await run([400, 200, 200], None) == ["groq"]
    assert await run([403, 500, 429], None) == provider_names

    chunk = {"document_id": "document", "chunk_id": "chunk", "filename": "fact.pdf",
             "metadata": {"page": 1}, "content": "The code is cobalt kestrel."}
    with patch.object(providers, "complete", return_value='{"answer":"cobalt kestrel","sources":[1]}'):
        answer = await providers.grounded_answer("What is the code?", [chunk])
        assert answer["citations"][0]["chunk_id"] == "chunk"
    with patch.object(providers, "complete", return_value='{"answer":"invented","sources":[2]}'):
        try:
            await providers.grounded_answer("What is the code?", [chunk])
        except providers.ProviderUnavailable:
            pass
        else:
            raise AssertionError("Expected an invalid citation to be rejected")


asyncio.run(main())
