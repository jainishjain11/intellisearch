FROM python:3.11-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
ARG SERVER=calculator-server
ENV MCP_SERVER=${SERVER}
COPY calculator-server/server.py calculator-server/server.py
COPY knowledge-base-server/server.py knowledge-base-server/server.py
CMD ["sh", "-c", "exec python \"$MCP_SERVER/server.py\""]
