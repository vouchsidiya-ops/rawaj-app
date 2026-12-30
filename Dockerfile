FROM node:22-alpine

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci --omit=dev 2>/dev/null || npm install --omit=dev

COPY index.html sw.js manifest.webmanifest icon.png icon-192.png server.js ./
COPY css ./css
COPY js ./js
COPY assets ./assets
COPY vendor ./vendor
COPY lib ./lib

ENV NODE_ENV=production
ENV PORT=8080
EXPOSE 8080

CMD ["node", "server.js"]
