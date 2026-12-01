# Long-running backend services (matching engine, optional simulator).
# Deploy to any container host with a persistent process: Fly.io, Railway, Render, ECS, a VM.
#   docker build -f services/Dockerfile -t courtside-engine .
#   docker run -e DATABASE_URL=... -e DATABASE_SSL_CA="$(cat prod-ca-2021.crt)" courtside-engine   # matching engine
#   docker run -e DATABASE_URL=... -e DATABASE_SSL_CA=... courtside-engine npm run simulator      # optional simulator
#   docker run -e DATABASE_URL=... -e DATABASE_SSL_CA=... -e RAPIDAPI_KEY=... courtside-engine npm run feed   # optional ITF M25 feed
FROM node:22-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm install --no-save tsx@4
COPY tsconfig.json ./
COPY src/lib ./src/lib
COPY services ./services
ENV NODE_ENV=production
# One engine instance writes at a time (Postgres advisory lock); extra replicas wait as hot standbys.
CMD ["npm", "run", "engine"]
