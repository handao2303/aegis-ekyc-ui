# Giao diện Aegis + gateway: build Next.js thành file tĩnh, rồi Caddy vừa phát giao diện vừa chuyển /ekyc-api, /rec-api vào service
FROM node:24-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
RUN npm ci
COPY next.config.mjs tsconfig.json tailwind.config.js postcss.config.mjs next-env.d.ts ./
COPY public ./public
COPY src ./src
COPY server/src/shared.ts server/src/personas.ts ./server/src/
# Gọi backend qua cùng địa chỉ (không cổng 8787/8788), không có tiền tố /aegis-ekyc-ui như GitHub Pages
ENV NEXT_PUBLIC_API_MODE=same-origin BASE_PATH=
RUN npm run build

FROM caddy:2-alpine
COPY docker/Caddyfile /etc/caddy/Caddyfile
COPY docker/web-entrypoint.sh /usr/local/bin/web-entrypoint.sh
COPY --from=build /app/out /srv
RUN chmod +x /usr/local/bin/web-entrypoint.sh
EXPOSE 80
ENTRYPOINT ["/usr/local/bin/web-entrypoint.sh"]
