# Edge router image for LOCAL simulation only.
# In Phase 5 the same code runs as a Cloudflare Worker instead.
# Build context is the repository root (see docker-compose.yml).

FROM node:22-alpine AS build
WORKDIR /repo
COPY . .
RUN npm ci && npm run build -w @cloudduel/edge

FROM node:22-alpine
WORKDIR /edge
ENV NODE_ENV=production
# The router has no runtime dependencies: only its compiled JavaScript is needed.
COPY --from=build /repo/edge/worker/package.json ./
COPY --from=build /repo/edge/worker/dist ./dist
USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/edge/status > /dev/null || exit 1
CMD ["node", "dist/node-server.js"]
