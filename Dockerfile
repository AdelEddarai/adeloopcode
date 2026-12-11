# ACode Cloud brain on any Docker host (Northflank, Railway, SnapDeploy, a VM...).
# The host injects PORT and the env vars from deploy/free-no-cards.md;
# the brain listens on PORT (default 8080) and answers HTTP + WebSockets.
FROM node:22-slim

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . ./

# Prebuild the web client once, here on the build machine: at startup the
# brain would otherwise bundle it in memory (slow + RAM-heavy on small free
# containers, which get killed mid-boot). CLIENT_DIR makes it read files.
RUN ./node_modules/.bin/tsx scripts/build-client.mts /app/prebuilt-client

# The brain listens on $PORT (hosts inject it); 8080 is the default and the
# port to open in the host's networking/security settings.
ENV PORT=8080 NODE_ENV=production CLIENT_DIR=/app/prebuilt-client
EXPOSE 8080
CMD ["npm", "run", "cloud"]
