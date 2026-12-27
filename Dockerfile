FROM oven/bun:1.5.0@sha256:01967713f1169462f5d7a800801b3371a1061262bb44b9425a9049cee5d8eed8
WORKDIR /app
COPY package.json ./
COPY CHANGELOG.md ./
COPY src ./src
ENV PORT=3000
ENV BUUJAI_DB=/data/buujai.sqlite
EXPOSE 3000
USER bun
CMD ["bun", "src/server/index.js"]
