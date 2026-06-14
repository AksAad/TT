# syntax=docker/dockerfile:1.7
# Multi-stage build for the Verakis API in a pnpm workspace.
FROM node:22-alpine AS builder
RUN npm install -g pnpm@9.15.9
ENV COREPACK_ENABLE_STRICT=0
WORKDIR /repo

# Copy workspace manifests first for cache reuse.
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY packages/core/package.json packages/core/
COPY packages/scoring/package.json packages/scoring/
COPY packages/ai/package.json packages/ai/
COPY packages/audit/package.json packages/audit/
COPY packages/agents/package.json packages/agents/
COPY packages/connectors/package.json packages/connectors/
COPY packages/plugins/package.json packages/plugins/

RUN pnpm install --frozen-lockfile

# Copy sources and build all packages + the API.
COPY packages packages
COPY apps/api apps/api
RUN pnpm --filter "@verakis/core" --filter "@verakis/scoring" --filter "@verakis/ai" \
        --filter "@verakis/audit" --filter "@verakis/connectors" --filter "@verakis/plugins" \
        --filter "@verakis/agents" --filter "@verakis/api" build

# ---------- runtime stage ----------
FROM node:22-alpine AS runtime
RUN npm install -g pnpm@9.15.9
ENV COREPACK_ENABLE_STRICT=0
WORKDIR /app
ENV NODE_ENV=production

# Carry the entire built workspace so workspace symlinks resolve at runtime.
COPY --from=builder /repo/package.json /repo/pnpm-workspace.yaml /repo/pnpm-lock.yaml ./
COPY --from=builder /repo/packages packages
COPY --from=builder /repo/apps/api apps/api
RUN pnpm install --prod --frozen-lockfile

WORKDIR /app/apps/api
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 \
  CMD wget -qO- http://127.0.0.1:4000/health || exit 1
CMD ["node", "dist/index.js"]
