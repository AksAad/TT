# syntax=docker/dockerfile:1.7
FROM node:22-alpine AS builder
RUN npm install -g pnpm@9.15.9
ENV COREPACK_ENABLE_STRICT=0
WORKDIR /repo
# Copy ALL workspace package.jsons so pnpm install at the root resolves the
# graph correctly. A filtered install with pnpm 11 hoisted typescript out of
# apps/web/node_modules, which broke `tsc` resolution at build time.
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/core/package.json packages/core/
COPY packages/scoring/package.json packages/scoring/
COPY packages/ai/package.json packages/ai/
COPY packages/audit/package.json packages/audit/
COPY packages/agents/package.json packages/agents/
COPY packages/connectors/package.json packages/connectors/
COPY packages/plugins/package.json packages/plugins/
RUN pnpm install --frozen-lockfile
COPY apps/web apps/web
ARG VITE_API_URL=http://localhost:4000
ENV VITE_API_URL=$VITE_API_URL
RUN pnpm --filter @verakis/web build

FROM nginx:1.27-alpine AS runtime
COPY --from=builder /repo/apps/web/dist /usr/share/nginx/html
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
HEALTHCHECK --interval=15s --timeout=3s --retries=5 CMD wget -qO- http://127.0.0.1/ || exit 1
