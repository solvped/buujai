FROM oven/bun:1
WORKDIR /app
COPY package.json ./
COPY src ./src
ENV PORT=3000
ENV BUUJAI_DB=/data/buujai.sqlite
EXPOSE 3000
CMD ["bun", "src/server/index.js"]
