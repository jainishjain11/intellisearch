FROM node:22-bookworm-slim AS gateway
WORKDIR /app/gateway
COPY apps/gateway/package*.json ./
RUN npm ci --omit=dev
COPY apps/gateway/index.js apps/gateway/routes.js ./
COPY infra/postgres/001-core.sql ./

FROM python:3.11-slim-bookworm
COPY --from=gateway /usr/local/bin/node /usr/local/bin/node
COPY --from=gateway /app/gateway /app/gateway
WORKDIR /app/rag
ENV DATABASE_SCHEMA=intellisearch
COPY services/rag-engine/requirements.txt /tmp/requirements.txt
RUN sed '/^sentence-transformers/d' /tmp/requirements.txt > /tmp/render-requirements.txt && pip install --no-cache-dir -r /tmp/render-requirements.txt 'onnxruntime>=1.20,<2' 'tokenizers>=0.21,<1' 'numpy>=2,<3'
RUN python -c "from pathlib import Path; from urllib.request import urlretrieve; p=Path('/app/model'); p.mkdir(); base='https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2/resolve/main/'; urlretrieve(base+'tokenizer.json', p/'tokenizer.json'); urlretrieve(base+'onnx/model_quint8_avx2.onnx', p/'model.onnx')"
COPY services/rag-engine/*.py ./
COPY mcp-servers/calculator-server/server.py ./render_calculator.py
COPY mcp-servers/knowledge-base-server/server.py ./render_knowledge.py
COPY infra/render/backend.py ./
ENV APP_ENV=production COOKIE_SECURE=true UPLOAD_STORAGE=s3 MINILM_ONNX_DIR=/app/model
ENV RAG_ENGINE_URL=http://127.0.0.1:8000 REQUIRE_RAG_READY=true
ENV MCP_KB_SERVER_URL=http://127.0.0.1:8000/knowledge/mcp MCP_CALCULATOR_SERVER_URL=http://127.0.0.1:8000/calculator/mcp
CMD ["python", "backend.py"]
