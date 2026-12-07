FROM node:22-alpine

WORKDIR /app

ENV NODE_ENV=production \
    MAIL_PORT=4100 \
    MAIL_HOST=0.0.0.0

COPY package*.json ./
RUN npm install --omit=dev

COPY src ./src

USER node
EXPOSE 4100

HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- "http://127.0.0.1:4100/health" || exit 1

CMD ["node", "src/server.js"]
