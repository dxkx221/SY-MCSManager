#!/usr/bin/env bash
# ============================================================================
# 把前端构建产物同步到各个前端域名的站点根目录
#
# 用法：
#   ./deploy-frontend.sh [dist目录]
#   默认 dist 目录：/opt/mcsmanager-multifront/frontend/dist
#
# 依赖：rsync
# 说明：
#   - 所有前端共用同一份构建产物，只是挂在不同域名下对外服务；
#   - 数据与登录态都在唯一的 Node 面板里，前端本身是无状态的；
#   - 某个域名被攻击时，其余域名仍然可用（限速与连接数按域独立）。
# ============================================================================
set -euo pipefail

DIST="${1:-/opt/mcsmanager-multifront/frontend/dist}"
DOMAINS=("fe1.mcszy.cn" "fe2.mcszy.cn" "fe3.mcszy.cn" "mcsm.mcszy.cn")

if [ ! -f "$DIST/index.html" ]; then
  echo "未找到构建产物：$DIST/index.html，请先执行 vite build" >&2
  exit 1
fi

for domain in "${DOMAINS[@]}"; do
  root="/www/wwwroot/$domain"
  mkdir -p "$root"
  # --delete 保证旧 hash 资源被清掉，避免磁盘被历史产物撑满
  rsync -a --delete --exclude '.user.ini' --exclude '.well-known' "$DIST"/ "$root"/
  chown -R www:www "$root" 2>/dev/null || true
  echo "[ok] $domain <- $DIST"
done

echo "全部前端静态资源已更新，无需重启 Node。"
