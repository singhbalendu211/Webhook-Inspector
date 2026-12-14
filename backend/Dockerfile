FROM node:24-alpine

WORKDIR /app

# Install production dependencies first for better layer caching
COPY package*.json ./
RUN npm ci --omit=dev

# Copy backend source
COPY src ./src

EXPOSE 5000

# In Docker, env vars are injected at runtime (no .env file inside image)
CMD ["node", "src/server.js"]