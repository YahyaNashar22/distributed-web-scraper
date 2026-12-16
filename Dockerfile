FROM node:26-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/worker/package.json apps/worker/package.json
COPY packages/application/package.json packages/application/package.json
COPY packages/infrastructure/package.json packages/infrastructure/package.json
RUN npm ci
COPY tsconfig.base.json ./
COPY apps apps
COPY packages packages
RUN npm run build && npm ci --omit=dev --ignore-scripts --offline --no-audit --no-fund

FROM node:26-bookworm-slim AS dependencies
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/node_modules node_modules

FROM dependencies AS browser
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
RUN node node_modules/playwright/cli.js install --with-deps --only-shell chromium && chmod -R a+rX /ms-playwright

FROM dependencies AS api
COPY --from=build /app/packages packages
COPY --from=build /app/apps apps
COPY package.json ./
COPY database database
COPY scripts scripts
COPY config config
COPY prompts prompts
COPY --chown=node:node eval/questions.json eval/questions.json
RUN mkdir artifacts && chown node:node artifacts
USER node
EXPOSE 3000
CMD ["node", "apps/api/dist/main.js"]

FROM browser AS worker
COPY --from=build /app/packages packages
COPY --from=build /app/apps apps
COPY package.json ./
COPY database database
COPY scripts scripts
COPY config config
COPY prompts prompts
RUN mkdir artifacts && chown node:node artifacts
USER node
CMD ["node", "apps/worker/dist/main.js"]

FROM node:26-bookworm-slim AS fixture
WORKDIR /app
COPY scripts/fixture-server.mjs scripts/fixture-server.mjs
USER node
EXPOSE 8080
CMD ["node", "scripts/fixture-server.mjs"]
