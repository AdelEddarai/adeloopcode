# ACode Cloud brain on any Docker host (Northflank, Railway, SnapDeploy, a VM...).
# The host injects PORT and the env vars from deploy/free-no-cards.md;
# the brain listens on PORT (default 8080) and answers HTTP + WebSockets.
FROM node:22-slim

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . ./

# The brain listens on $PORT (hosts inject it); 8080 is the default and the
# port to open in the host's networking/security settings.
ENV PORT=8080 NODE_ENV=production
EXPOSE 8080
CMD ["npm", "run", "cloud"]
