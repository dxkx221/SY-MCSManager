#!/usr/bin/env bash
# ============================================================================
# MCSManager 多前端 nginx 配置生成器
#
# 一条命令为任意数量、任意域名生成一套「按域隔离限速 + 静态资源直出」的反向代理配置。
# 面板本身不需要任何改动：它不关心请求来自哪个域名，数据永远只有一份。
#
# 用法示例：
#   ./gen-multifront.sh -o /www/server/panel/vhost/nginx/0-mcsm-multifront.conf \
#       panel.example.com panel2.example.com panel3.example.com
#
#   还没有证书时先跑 HTTP：
#   ./gen-multifront.sh --http-only panel.example.com panel2.example.com
#
#   Nginx 是宝塔环境时，输出到 /www/server/panel/vhost/nginx/0-*.conf，
#   该目录会被 include 进 http{}，upstream / map / limit_*_zone 都能生效。
# ============================================================================
set -euo pipefail

PANEL_ADDR="127.0.0.1"
PANEL_PORT="23333"
WWW_ROOT="/www/wwwroot"
CERT_DIR="/www/server/panel/vhost/cert"
LOG_DIR="/www/wwwlogs"
REQ_RATE="30"
API_RATE="12"
CONN_LIMIT="40"
BURST=""
HTTP_ONLY="0"
OUT="-"

die() { echo "错误：$*" >&2; exit 1; }

usage() { sed -n '2,22p' "$0" | sed 's/^# \{0,1\}//'; exit 0; }

DOMAINS=()
while [ $# -gt 0 ]; do
  case "$1" in
    -p|--panel-port)  PANEL_PORT="${2:?}"; shift 2 ;;
    -a|--panel-addr)  PANEL_ADDR="${2:?}"; shift 2 ;;
    -r|--www-root)    WWW_ROOT="${2:?}"; shift 2 ;;
    -c|--cert-dir)    CERT_DIR="${2:?}"; shift 2 ;;
    -l|--log-dir)     LOG_DIR="${2:?}"; shift 2 ;;
    -R|--req-rate)    REQ_RATE="${2:?}"; shift 2 ;;
    -A|--api-rate)    API_RATE="${2:?}"; shift 2 ;;
    -C|--conn)        CONN_LIMIT="${2:?}"; shift 2 ;;
    -b|--burst)       BURST="${2:?}"; shift 2 ;;
    -o|--out)         OUT="${2:?}"; shift 2 ;;
    --http-only)      HTTP_ONLY="1"; shift ;;
    -h|--help)        usage ;;
    --) shift; while [ $# -gt 0 ]; do DOMAINS+=("$1"); shift; done ;;
    -*) die "未知参数 $1，用 -h 查看用法" ;;
    *) DOMAINS+=("$1"); shift ;;
  esac
done

[ ${#DOMAINS[@]} -gt 0 ] || die "至少给一个域名"

case "$PANEL_PORT" in ''|*[!0-9]*) die "面板端口必须是数字" ;; esac
case "$REQ_RATE"  in ''|*[!0-9]*) die "限速必须是数字" ;; esac
case "$API_RATE"  in ''|*[!0-9]*) die "限速必须是数字" ;; esac
case "$CONN_LIMIT" in ''|*[!0-9]*) die "并发数必须是数字" ;; esac
[ -n "$BURST" ] || BURST=$(( REQ_RATE * 4 ))

REQ_BURST=$BURST
API_BURST=$(( API_RATE * 5 ))

safe_name() { printf '%s' "$1" | tr '.-' '__' | tr -cd 'a-z0-9_'; }

emit() { if [ "$OUT" = "-" ]; then cat; else cat >> "$OUT"; fi; }

if [ "$OUT" != "-" ]; then
  : > "$OUT"
  echo "// 由 gen-multifront.sh 生成，重新生成会覆盖本文件" >&2
fi

{
cat <<EOF
# ===========================================================================
# MCSManager 多前端配置 —— 由 gen-multifront.sh 自动生成，请勿手工编辑
#
# 后端（唯一）：${PANEL_ADDR}:${PANEL_PORT}
# 前端（${#DOMAINS[@]} 个）：${DOMAINS[*]}
#
# 设计要点：
#   1. 页面 / JS / CSS 由 nginx 直接从 ${WWW_ROOT}/<域名> 输出，不经过 Node；
#   2. 每个前端域名有独立的请求限速桶和并发上限，互不影响；
#   3. 只有 /api/ 才转发给 Node 面板；
#   4. 面板端把「会话 Cookie 域」设为父域后，登录态在所有前端通用。
# ===========================================================================
EOF

if [ "$HTTP_ONLY" = "0" ]; then
cat <<'EOF'

# ---------- WebSocket 升级头 ----------
map $http_upgrade $mcsm_conn_upgrade {
    default upgrade;
    ''      close;
}
EOF
fi

cat <<EOF

# ---------- 上游：唯一的 Node 面板 ----------
upstream mcsm_panel_${PANEL_PORT} {
    server ${PANEL_ADDR}:${PANEL_PORT};
    keepalive 64;
}

# ---------- 按域隔离的限速桶 ----------
# 页面 / 静态资源：${REQ_RATE}r/s，突发 ${REQ_BURST}
# 接口：${API_RATE}r/s，突发 ${API_BURST}
# 单 IP 并发连接：${CONN_LIMIT}
EOF

for d in "${DOMAINS[@]}"; do
  s=$(safe_name "$d")
  cat <<EOF
limit_req_zone  \$binary_remote_addr zone=mf_${s}_req:20m  rate=${REQ_RATE}r/s;
limit_req_zone  \$binary_remote_addr zone=mf_${s}_api:20m  rate=${API_RATE}r/s;
limit_conn_zone \$binary_remote_addr zone=mf_${s}_conn:10m;
EOF
done

cat <<'EOF'

# ---------- 日志格式：一眼看出打的是哪个前端 ----------
log_format mcsm_front '$remote_addr - [$time_local] "$host" "$request" '
                      '$status $body_bytes_sent rt=$request_time '
                      'ua="$http_user_agent"';
EOF

for d in "${DOMAINS[@]}"; do
  s=$(safe_name "$d")
  cat <<EOF

# ===========================================================================
# ${d}
# ===========================================================================
server {
    listen 80;
    server_name ${d};
EOF
  if [ "$HTTP_ONLY" = "0" ]; then
cat <<EOF
    return 301 https://\$host\$request_uri;
}
EOF
  else
cat <<EOF

    root  ${WWW_ROOT}/${d};
    index index.html;

    access_log ${LOG_DIR}/${d}.log mcsm_front;
    error_log  ${LOG_DIR}/${d}.error.log;

    limit_conn       mf_${s}_conn ${CONN_LIMIT};
    limit_req_status 429;
    limit_conn_status 429;

    location ^~ /assets/ {
        limit_req zone=mf_${s}_req burst=${REQ_BURST} nodelay;
        expires 30d;
        add_header Cache-Control "public, immutable";
        access_log off;
        try_files \$uri =404;
    }

    location /api/ {
        limit_req zone=mf_${s}_api burst=${API_BURST} nodelay;
        proxy_pass http://mcsm_panel_${PANEL_PORT};
        proxy_http_version 1.1;
        proxy_set_header Host              \$host;
        proxy_set_header X-Real-IP         \$remote_addr;
        proxy_set_header X-Forwarded-For   \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_set_header Upgrade           \$http_upgrade;
        proxy_set_header Connection        "upgrade";
        proxy_read_timeout   3600s;
        proxy_send_timeout   3600s;
        client_max_body_size 600m;
        proxy_request_buffering off;
        proxy_buffering off;
    }

    location / {
        limit_req zone=mf_${s}_req burst=${REQ_BURST} nodelay;
        try_files \$uri \$uri/ /index.html;
    }
}
EOF
  fi

  if [ "$HTTP_ONLY" = "0" ]; then
cat <<EOF

server {
    listen 443 ssl;
    http2 on;
    server_name ${d};

    ssl_certificate     ${CERT_DIR}/${d}/fullchain.pem;
    ssl_certificate_key ${CERT_DIR}/${d}/privkey.pem;
    ssl_protocols       TLSv1.2 TLSv1.3;
    ssl_session_cache   shared:mcsm_ssl:20m;
    ssl_session_timeout 1h;

    root  ${WWW_ROOT}/${d};
    index index.html;

    access_log ${LOG_DIR}/${d}.log mcsm_front;
    error_log  ${LOG_DIR}/${d}.error.log;

    limit_conn       mf_${s}_conn ${CONN_LIMIT};
    limit_req_status 429;
    limit_conn_status 429;

    location ^~ /assets/ {
        limit_req zone=mf_${s}_req burst=${REQ_BURST} nodelay;
        expires 30d;
        add_header Cache-Control "public, immutable";
        access_log off;
        try_files \$uri =404;
    }

    location /api/ {
        limit_req zone=mf_${s}_api burst=${API_BURST} nodelay;
        proxy_pass http://mcsm_panel_${PANEL_PORT};
        proxy_http_version 1.1;
        proxy_set_header Host              \$host;
        proxy_set_header X-Real-IP         \$remote_addr;
        proxy_set_header X-Forwarded-For   \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_set_header Upgrade           \$http_upgrade;
        proxy_set_header Connection        \$mcsm_conn_upgrade;
        proxy_read_timeout   3600s;
        proxy_send_timeout   3600s;
        client_max_body_size 600m;
        proxy_request_buffering off;
        proxy_buffering off;
    }

    location / {
        limit_req zone=mf_${s}_req burst=${REQ_BURST} nodelay;
        try_files \$uri \$uri/ /index.html;
    }
}
EOF
  fi
done
} | emit

if [ "$OUT" != "-" ]; then
  cat >&2 <<EOF

已生成：${OUT}

接下来（缺一不可）：
  1. DNS：给每个域名加 A 记录指向本机
       $(for d in "${DOMAINS[@]}"; do printf '%s ' "${d}"; done)
  2. 证书：每个域名单独申请，放到
       ${CERT_DIR}/<域名>/fullchain.pem 与 privkey.pem
     （没证书时先用 --http-only 生成一版）
  3. 静态文件：把前端构建产物铺到每个域名目录
       $(for d in "${DOMAINS[@]}"; do printf '%s ' "${WWW_ROOT}/${d}"; done)
     用 deploy/deploy-frontend.sh 一次搞定
  4. 面板后台 → 系统设置 → 会话 Cookie 域，填父域（例如 .example.com）
     然后重启 mcsm-web，让会话在所有前端之间共享
  5. 生效：nginx -t && nginx -s reload
EOF
fi
