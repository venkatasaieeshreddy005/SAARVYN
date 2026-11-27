# SAARVYN backend: Express API, background jobs, realtime and the demo seed.
FROM node:22-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY backend/package.json backend/
COPY frontend/package.json frontend/
# Only the backend's own packages (and shared), exact versions from package-lock.json.
RUN npm ci --omit=dev --workspace backend --workspace shared --include-workspace-root=false --no-audit --no-fund
COPY shared shared
COPY backend/src backend/src
RUN mkdir -p storage data && chown -R node:node /app
USER node
EXPOSE 4000
CMD ["node", "backend/src/main.js"]
