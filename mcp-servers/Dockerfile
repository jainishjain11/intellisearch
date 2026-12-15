FROM python:3.11-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
ARG SERVER
COPY ${SERVER}/server.py .
CMD ["python", "server.py"]
