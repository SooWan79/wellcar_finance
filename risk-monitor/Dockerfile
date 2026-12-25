# 리스크 상시모니터링 컨테이너 이미지
#   docker build -t risk-monitor .
#   docker run -d --name risk-monitor -p 8080:8080 -v risk-data:/data risk-monitor
#   docker logs risk-monitor        처음 사용 설정 코드가 여기에 나온다
# DB, 암호화 열쇠, 백업은 모두 /data에 있으므로 컨테이너를 새로 만들어도 남는다.
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

FROM node:22-slim
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080 RM_DATA_DIR=/data
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY src/core ./src/core
COPY src/server ./src/server
COPY --from=build /app/dist/web ./dist/web
RUN mkdir /data && chown node:node /data
USER node
VOLUME ["/data"]
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s CMD ["node", "-e", "fetch('http://127.0.0.1:' + process.env.PORT + '/api/session').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "--disable-warning=ExperimentalWarning", "src/server/main.ts"]
