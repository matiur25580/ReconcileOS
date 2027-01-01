FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates openssl && rm -rf /var/lib/apt/lists/*
WORKDIR /workspace
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
RUN npm ci
COPY . .
ENV NODE_ENV=development
ENV API_PORT=4000
EXPOSE 4000
CMD ["sh", "-c", "npm run db:generate --workspace @reconcileos/api && npm run db:migrate:deploy --workspace @reconcileos/api && npm run db:contract:emit --workspace @reconcileos/api && npm run dev --workspace @reconcileos/api"]
