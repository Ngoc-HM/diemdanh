#!/bin/sh
# Giữ bản ghi A của APP_DOMAIN trên Cloudflare trùng IP LAN hiện tại của máy
# chủ (service ddns trong docker-compose.yml, network_mode: host). Router cấp
# IP động nên IP máy chủ có thể đổi; không có job này thì tên miền trỏ về IP cũ.
#
# Mỗi DDNS_INTERVAL giây (mặc định 300): lấy IP LAN của máy chủ, đọc bản ghi
# trên Cloudflare, lệch thì cập nhật. Chỉ ghi log khi có thay đổi hoặc lỗi.
#
# Biến môi trường (từ .env qua env_file):
#   APP_DOMAIN            tên miền nội bộ, vd company.jupiter-ai.pro
#   CLOUDFLARE_API_TOKEN  token quyền Zone · DNS · Edit (dùng chung với Caddy)
#   CLOUDFLARE_ZONE       tên zone, mặc định lấy hai phần cuối của APP_DOMAIN
#   DDNS_INTERVAL         số giây giữa hai lần kiểm tra, mặc định 300
set -u

domain=${APP_DOMAIN:-}
token=${CLOUDFLARE_API_TOKEN:-}
interval=${DDNS_INTERVAL:-300}

if [ -z "$domain" ] || [ -z "$token" ]; then
  echo "[ddns] thiếu APP_DOMAIN hoặc CLOUDFLARE_API_TOKEN, không làm gì"
  exec sleep infinity
fi

zone=${CLOUDFLARE_ZONE:-$(echo "$domain" | awk -F. '{ print $(NF-1) "." $NF }')}
api="https://api.cloudflare.com/client/v4"
auth="Authorization: Bearer $token"

cf() { curl -s --max-time 20 -H "$auth" -H "Content-Type: application/json" "$@"; }

zone_id=""
record_id=""
echo "[ddns] giữ $domain trùng IP LAN máy chủ, kiểm tra mỗi ${interval}s"

while true; do
  # IP LAN: địa chỉ nguồn của đường ra mặc định (không lấy IP Tailscale / Docker).
  ip=$(ip -4 route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p')
  if [ -z "$ip" ]; then
    echo "[ddns] chưa lấy được IP LAN"
  else
    if [ -z "$zone_id" ]; then
      zone_id=$(cf "$api/zones?name=$zone" | jq -r '.result[0].id // empty')
    fi
    if [ -n "$zone_id" ]; then
      record=$(cf "$api/zones/$zone_id/dns_records?type=A&name=$domain")
      record_id=$(echo "$record" | jq -r '.result[0].id // empty')
      current=$(echo "$record" | jq -r '.result[0].content // empty')
      if [ -z "$record_id" ]; then
        echo "[ddns] không thấy bản ghi A của $domain trên Cloudflare"
      elif [ "$current" != "$ip" ]; then
        result=$(cf -X PATCH --data "{\"content\":\"$ip\"}" "$api/zones/$zone_id/dns_records/$record_id")
        if [ "$(echo "$result" | jq -r '.success')" = "true" ]; then
          echo "[ddns] $domain: $current -> $ip"
        else
          echo "[ddns] cập nhật lỗi: $(echo "$result" | jq -c '.errors')"
        fi
      fi
    else
      echo "[ddns] không tìm thấy zone $zone (kiểm tra token)"
    fi
  fi
  sleep "$interval"
done
