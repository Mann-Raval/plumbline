# ONE container with the API and the website: used for free hosting (see render.yaml and docs/FREE-DEPLOY.md).
# The multi-container production setup uses Backend/Dockerfile and frontend/Dockerfile instead.

# --- 1. build the website ---
FROM node:22-alpine AS web
WORKDIR /web
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# --- 2. the API, which also serves the built website ---
FROM node:22-bookworm-slim
# Chrome (for PDF resumes) needs a lot of memory. Leave it out on small free servers:
#   docker build --build-arg INSTALL_CHROMIUM=true .
ARG INSTALL_CHROMIUM=false
RUN if [ "$INSTALL_CHROMIUM" = "true" ]; then \
      apt-get update && apt-get install -y --no-install-recommends chromium fonts-liberation && rm -rf /var/lib/apt/lists/*; \
    fi

ENV NODE_ENV=production \
    PUPPETEER_SKIP_DOWNLOAD=true \
    PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium \
    PUPPETEER_NO_SANDBOX=true \
    SERVE_FRONTEND=true \
    FRONTEND_DIST=/app/frontend-dist \
    PDF_ENABLED=$INSTALL_CHROMIUM

WORKDIR /app
COPY Backend/package*.json ./
RUN npm ci --omit=dev
COPY Backend/ ./
COPY --from=web /web/dist /app/frontend-dist

USER node
EXPOSE 10000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.js"]
