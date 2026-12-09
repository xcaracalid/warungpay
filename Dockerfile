# WarungPay dashboard (read-only demo UI).
#   docker build -t warungpay .
#   docker run -p 4020:4020 -e WARUNGPAY_ADDRESS=0x... warungpay
FROM node:22-alpine
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --ignore-scripts
COPY web ./web
ENV PORT=4020
EXPOSE 4020
HEALTHCHECK --interval=30s CMD wget -qO- http://127.0.0.1:4020/healthz || exit 1
CMD ["node", "web/server.mjs"]
