# ACode Cloud brain on any Docker host (Northflank, Railway, SnapDeploy, a VM...).
# The host injects PORT and the env vars from deploy/free-no-cards.md;
# the brain listens on PORT (default 8080) and answers HTTP + WebSockets.
FROM node:22-slim

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . ./

# Hosts (Render/Railway/Northflank) set PORT themselves; 8080 is the default.
CMD ["npm", "run", "cloud"]
