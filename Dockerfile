# ==========================================
# Helping Services Partner Sub-Backend Dockerfile
# Production-ready, multi-stage Alpine build
# ==========================================

# ------------------------------------------
# Stage 1: Build & Compile TypeScript
# ------------------------------------------
FROM node:22-alpine AS builder

WORKDIR /app

# Copy package manifests
COPY package*.json ./
COPY tsconfig.json ./

# Install all dependencies (including devDependencies required for tsc compilation)
RUN npm ci

# Copy TypeScript source code
COPY src/ ./src/

# Compile TypeScript to dist/
RUN npm run build

# Prune devDependencies to keep final image clean and lightweight
RUN npm prune --production

# ------------------------------------------
# Stage 2: Minimal Production Runtime
# ------------------------------------------
FROM node:22-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=10000

# Install dumb-init for proper PID 1 signal forwarding and curl for container health check
RUN apk add --no-cache dumb-init curl

# Copy production node_modules and compiled JavaScript
COPY package*.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist

# Security: Run as unprivileged node user
USER node

# Expose Render standard port
EXPOSE 10000

# Health check probe
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD curl -f http://localhost:10000/ping || exit 1

# Start server using dumb-init
CMD ["dumb-init", "node", "dist/server.js"]
