FROM node:20-alpine

WORKDIR /opt/mcsmanager/web
COPY web/ ./

RUN npm ci --omit=dev --no-fund --no-audit

EXPOSE 23333
VOLUME ["/opt/mcsmanager/web/data", "/opt/mcsmanager/web/logs"]

CMD ["node", "app.js", "--max-old-space-size=8192"]
