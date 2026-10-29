#!/usr/bin/env bash
# ============================================================================
# 把前端构建产物铺到各个前端域名目录
#
# 用法：
#   ./deploy-frontend.sh [选项] 域名1 [域名2 ...]
#
#   ./deploy-frontend.sh \
#       --dist /opt/mcsmanager/frontend/dist \
#       --www-root /www/wwwroot \
#       panel.example.com panel2.example.com
#
# 说明：
#   - 所有前端共用同一份构建产物，只是挂在不同域名下对外服务；
#   - 前端本身无状态，换文件即可，不需要重启 Node，也不需要重启 nginx；
#   - 某个域名被攻击时其余域名仍可用（限速与并发按域独立，见 gen-multifront.sh）。
# ============================================================================
set -euo pipefail

DIST="/opt/mcsmanager/frontend/dist"
WWW_ROOT="/www/wwwroot"
OWNER="www:www"

die() { echo "错误：$*" >&2; exit 1; }

usage() { sed -n '2,17p' "$0" | sed 's/^# \{0,1\}//'; exit 0; }

DOMAINS=()
while [ $# -gt 0 ]; do
  case "$1" in
    -d|--dist)     DIST="${2:?}"; shift 2 ;;
    -r|--www-root) WWW_ROOT="${2:?}"; shift 2 ;;
    -O|--owner)    OWNER="${2:?}"; shift 2 ;;
    -h|--help)     usage ;;
    --) shift; while [ $# -gt 0 ]; do DOMAINS+=("$1"); shift; done ;;
    -*) die "未知参数 $1，用 -h 查看用法" ;;
    *) DOMAINS+=("$1"); shift ;;
  esac
done

[ ${#DOMAINS[@]} -gt 0 ] || die "至少给一个域名"
[ -f "$DIST/index.html" ] || die "未找到构建产物：$DIST/index.html，请先执行 vite build"
command -v rsync >/dev/null 2>&1 || die "缺少 rsync"

for domain in "${DOMAINS[@]}"; do
  root="${WWW_ROOT}/${domain}"
  mkdir -p "$root"
  # --delete 清掉旧 hash 资源，避免历史产物把磁盘撑满
  rsync -a --delete \
    --exclude '.user.ini' \
    --exclude '.well-known' \
    "$DIST"/ "$root"/
  chown -R "$OWNER" "$root" 2>/dev/null || true
  echo "[ok] ${domain} <- ${DIST}"
done

echo "全部前端静态资源已更新，无需重启 Node 与 nginx。"
