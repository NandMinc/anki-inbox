# JMdict, turned into a database for the site to look words up in. Rebuilt only when the script changes.
FROM node:24-alpine AS dictionary
WORKDIR /app
COPY apps/site/scripts apps/site/scripts
RUN node --disable-warning=ExperimentalWarning apps/site/scripts/build-dictionary.ts /dictionary.db

# The review site. The PC agent isn't in here; it runs next to Anki.
FROM node:24-alpine

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4680 \
    DATABASE=/data/anki-inbox.db \
    DICTIONARY=/app/dictionary.db
WORKDIR /app

COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/
COPY apps/site/package.json apps/site/
COPY apps/pc/package.json apps/pc/
RUN npm ci --omit=dev --workspace apps/site && npm cache clean --force

COPY --from=dictionary /dictionary.db ./

# Node runs the TypeScript directly, so there is no build step.
COPY packages/core/src packages/core/src
COPY apps/site/src apps/site/src
COPY apps/site/public apps/site/public

# The host runs this as 568:568 with a read-only filesystem. Only /data is written to.
RUN mkdir /data && chown 568:568 /data
VOLUME /data
USER 568:568
EXPOSE 4680
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT}/healthz`).then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "--disable-warning=ExperimentalWarning", "apps/site/src/server.ts"]
