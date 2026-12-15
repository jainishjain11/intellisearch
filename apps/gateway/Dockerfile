FROM node:20-alpine

WORKDIR /app
COPY apps/gateway/package*.json ./
RUN npm ci --omit=dev

COPY apps/gateway/index.js apps/gateway/routes.js ./
COPY infra/postgres/001-core.sql ./

EXPOSE 4000
CMD ["npm", "start"]
