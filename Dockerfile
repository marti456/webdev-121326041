# Single-stage image: install everything, build the React frontend into dist/,
# then drop the dev dependencies so only what server.js needs stays in the image.
FROM node:22-slim

WORKDIR /app

# Dependencies first, so this layer is cached until package*.json changes.
COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build && npm prune --omit=dev

# Production: serve dist/, secure cookies, trust Render's proxy. Render sets PORT itself.
ENV NODE_ENV=production
EXPOSE 3000

# COPY keeps the file modes of the machine that ran the build (R7). Make the app readable
# and not writable for everyone else, so the node user can run it whatever those modes were.
RUN chmod -R a+rX,go-w /app

# Do not run as root inside the container.
USER node

CMD ["node", "server.js"]
