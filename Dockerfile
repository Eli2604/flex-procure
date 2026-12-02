# One image, three roles (CONTRACTS_ROLE = web | worker | mcp).
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

FROM node:22-alpine
ENV NODE_ENV=production CONTRACTS_DATA_DIR=/data
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 3150 3151
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${CONTRACTS_PORT:-3150}${CONTRACTS_BASE_PATH:-}/health" >/dev/null 2>&1 || [ "$CONTRACTS_ROLE" != "web" ]
CMD ["node", "src/index.js"]
