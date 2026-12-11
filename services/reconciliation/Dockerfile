# reconciliation-service (Đối soát, Hạn mức): Node.js chạy thẳng TypeScript, dữ liệu ở Postgres qua DB_PATH
FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production PORT=8788 HOST=0.0.0.0
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY src ./src
USER node
EXPOSE 8788
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s --retries=6 \
  CMD node -e "fetch('http://127.0.0.1:8788/api/v1/rec/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "--disable-warning=ExperimentalWarning", "src/main.ts"]
