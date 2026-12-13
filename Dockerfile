# Stage 1: Build the React frontend + compile the server (Q8)
FROM node:26-alpine AS builder
WORKDIR /app
COPY package*.json ./
COPY app/package.json ./app/
RUN npm ci --ignore-scripts
COPY . .
RUN npm run build

# Stage 2: Production runner
FROM node:26-alpine AS runner
WORKDIR /app
COPY package*.json ./
COPY app/package.json ./app/
RUN npm ci --omit=dev --ignore-scripts
# Compiled server artifact (app/server-dist, incl. its CommonJS
# package.json marker) + frontend build from the builder stage.
# Server sources are not needed at runtime.
COPY --from=builder /app/app/server-dist ./app/server-dist
COPY --from=builder /app/app/dist ./app/dist
RUN SKIP_GEOIP_DOWNLOAD=false node app/server-dist/server/scripts/download-geoip.js
EXPOSE 4000
ENV NODE_ENV=production
ENV API_PORT=4000
CMD ["node", "app/server-dist/server/index.js"]
