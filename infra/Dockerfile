FROM node:24-alpine AS base
RUN npm i -g pnpm@12.29.0
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig*.json ./
COPY packages/contracts/package.json packages/contracts/
COPY packages/engine/package.json packages/engine/
COPY packages/platform/package.json packages/platform/
COPY services/identity/package.json services/identity/
COPY services/workflow/package.json services/workflow/
COPY services/worker/package.json services/worker/
COPY apps/web/package.json apps/web/

# Một image cho ba service, lệnh di chuyển dữ liệu và sao lưu; compose chọn lệnh chạy.
FROM base AS services
RUN apk add --no-cache postgresql17-client tzdata && pnpm install --frozen-lockfile --filter '!@ew/web'
COPY packages packages
COPY services services
COPY scripts scripts
ENV NODE_ENV=production TZ=Asia/Ho_Chi_Minh
RUN mkdir /backups && chown node /backups
USER node

FROM base AS web-build
RUN pnpm install --frozen-lockfile --filter '@ew/web...'
COPY packages packages
COPY apps/web apps/web
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm --filter @ew/web build

FROM node:24-alpine AS web
WORKDIR /app
ENV NODE_ENV=production PORT=4000 HOSTNAME=0.0.0.0 NEXT_TELEMETRY_DISABLED=1
COPY --from=web-build /app/apps/web/.next/standalone ./
COPY --from=web-build /app/apps/web/.next/static apps/web/.next/static
USER node
CMD ["node", "apps/web/server.js"]
