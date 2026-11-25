FROM oven/bun:1.4.5-alpine

WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production
COPY src ./src
COPY dados_produtos.csv ./
RUN mkdir -p /app/data && chown bun:bun /app/data

ENV NODE_ENV=production HOST=0.0.0.0
USER bun
EXPOSE 3000
CMD ["bun", "src/index.ts"]
