#!/bin/sh
# Tạo cấu hình mật khẩu demo từ biến môi trường rồi chạy Caddy.
# DEMO_PASSWORD trống → không đặt mật khẩu (chỉ nên dùng khi không mở tunnel).
set -e
if [ -n "$DEMO_PASSWORD" ]; then
  HASH=$(caddy hash-password --plaintext "$DEMO_PASSWORD")
  printf 'basic_auth {\n\t%s %s\n}\n' "${DEMO_USER:-aegis}" "$HASH" > /etc/caddy/auth.caddy
else
  : > /etc/caddy/auth.caddy
fi
exec caddy run --config /etc/caddy/Caddyfile --adapter caddyfile
