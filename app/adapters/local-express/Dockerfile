# CloudDuel API image for local development.
# Build context is the repository root (see docker-compose.yml).

# ---- Stage 1: install everything and compile TypeScript ----
FROM node:22-alpine AS build
WORKDIR /repo
COPY . .
RUN npm ci \
 && npm run build -w @cloudduel/core -w @cloudduel/storage-dynamodb -w @cloudduel/local-express \
 && npm prune --omit=dev

# ---- Stage 2: small runtime image with only compiled code ----
FROM node:22-alpine
WORKDIR /repo
ENV NODE_ENV=production
COPY --from=build /repo/package.json ./
COPY --from=build /repo/node_modules ./node_modules
COPY --from=build /repo/app/core/package.json ./app/core/
COPY --from=build /repo/app/core/dist ./app/core/dist
COPY --from=build /repo/app/storage/dynamodb/package.json ./app/storage/dynamodb/
COPY --from=build /repo/app/storage/dynamodb/dist ./app/storage/dynamodb/dist
COPY --from=build /repo/app/adapters/local-express/package.json ./app/adapters/local-express/
COPY --from=build /repo/app/adapters/local-express/dist ./app/adapters/local-express/dist

# Run as the unprivileged "node" user, not root.
USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health > /dev/null || exit 1
CMD ["node", "app/adapters/local-express/dist/server.js"]
