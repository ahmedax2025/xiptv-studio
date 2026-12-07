FROM node:24-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    fonts-dejavu-core \
    fonts-noto-core \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json ./
COPY server/package.json ./server/
COPY client/package.json ./client/

RUN npm install && npm --prefix server install && npm --prefix client install

COPY server ./server
COPY client ./client

RUN npm --prefix client run build && npm --prefix server run build

ENV NODE_ENV=production
ENV PORT=8444
ENV XIPTV_STORAGE_DIR=/app/storage

EXPOSE 8444

VOLUME ["/app/storage"]

CMD ["node", "server/dist/index.js"]
