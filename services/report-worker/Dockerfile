# Stage 1: Build
FROM node:18-alpine AS builder
WORKDIR /usr/src/app
COPY package*.json ./
RUN npm install --omit=dev

# Stage 2: Production Run
FROM node:18-alpine
ENV NODE_ENV=production
WORKDIR /usr/src/app

# Run as non-root user for security best practices
USER node

COPY --chown=node:node package*.json ./
COPY --chown=node:node --from=builder /usr/src/app/node_modules ./node_modules
COPY --chown=node:node src/ ./src

EXPOSE 5003
CMD ["node", "src/index.js"]
