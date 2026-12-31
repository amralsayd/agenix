FROM node:26-slim AS web
WORKDIR /build/web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-fund --no-audit
COPY web/ ./
COPY project/src/domain/ /build/project/src/domain/
RUN npm run build

FROM node:26-slim
WORKDIR /app
ENV NODE_ENV=production
COPY project/package.json project/package-lock.json ./
RUN npm ci --omit=dev --omit=optional --no-fund --no-audit
COPY project/ ./
COPY --from=web /build/web/dist /web
USER node
CMD ["node", "src/server.js"]
