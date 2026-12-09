# syntax=docker/dockerfile:1

# ---- build: compile TypeScript ----
FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

# ---- runtime: production deps + compiled JS only ----
FROM node:24-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY config.json ./

# data/ holds the NeDB database (mount a volume here). secrets/ holds the
# Google key (bind-mount it). Owned by the unprivileged node user.
RUN mkdir -p data secrets && chown node:node data secrets
USER node

# Register slash commands on start (an idempotent bulk overwrite), then run the bot.
# A failed registration is logged but doesn't stop the bot.
CMD ["sh", "-c", "node dist/deploy-commands.js || echo 'Slash command registration failed, starting anyway'; exec node dist/index.js"]
