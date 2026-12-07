#!/usr/bin/env bash
set -euo pipefail

# =====================================================================
# XIPTV STUDIO Enterprise v2.0 — Safe Non-Disruptive Ubuntu Installer
# - NEVER reboots the server
# - NEVER touches or restarts existing services (Nginx, XUI, StreamCreed, etc.)
# - Automatically picks a FREE port (starts at 8444) if 8444 is already in use
# - Only opens its own chosen port without touching existing firewall rules
# One-Command Install:
#   curl -fsSL https://raw.githubusercontent.com/ahmedax2025/xiptv-studio/main/install-ubuntu.sh | sudo bash
# =====================================================================

export DEBIAN_FRONTEND=noninteractive
export NEEDRESTART_MODE=l

REPO_URL="${XIPTV_REPO:-https://github.com/ahmedax2025/xiptv-studio.git}"
INSTALL_DIR="/opt/xiptv-studio"
REQUESTED_PORT="${XIPTV_PORT:-8444}"
SERVICE_NAME="xiptv-studio"

echo "============================================================"
echo "   XIPTV STUDIO Enterprise — Safe Ubuntu Installer"
echo "   (Zero Reboot | Zero Impact on Existing Services/Ports)"
echo "============================================================"

if [[ $EUID -ne 0 ]]; then
  echo "[ERROR] Please run as root (sudo bash install-ubuntu.sh)"
  exit 1
fi

# 1. Pick a guaranteed FREE port (starts at 8444, increments if another service uses it!)
is_port_busy() {
  local p="$1"
  if command -v ss >/dev/null 2>&1; then
    ss -ltnH 2>/dev/null | awk '{print $4}' | grep -qE "(:|^)${p}$"
  elif command -v netstat >/dev/null 2>&1; then
    netstat -ltn 2>/dev/null | awk '{print $4}' | grep -qE "(:|^)${p}$"
  else
    return 1
  fi
}

# Stop only our own service if upgrading so we can reuse its existing port cleanly
if systemctl is-active --quiet "${SERVICE_NAME}" 2>/dev/null; then
  systemctl stop "${SERVICE_NAME}" || true
fi

PORT="${REQUESTED_PORT}"
while is_port_busy "${PORT}"; do
  echo "[INFO] Port ${PORT} is already in use by another service — trying next free port..."
  PORT=$((PORT + 1))
done
echo "[OK] Selected dedicated free port for XIPTV STUDIO: ${PORT}"

# 2. Hardware Check (CPU + GPU with Auto-Fallback)
CPU_CORES=$(nproc)
RAM_MB=$(free -m | awk '/Mem:/ {print $2}')
echo "[INFO] CPU Cores: ${CPU_CORES} | RAM: ${RAM_MB} MB"
if command -v nvidia-smi >/dev/null 2>&1; then
  echo "[INFO] NVIDIA GPU Detected: $(nvidia-smi --query-gpu=name --format=csv,noheader | head -n1)"
  echo "[INFO] GPU NVENC selectable in UI (auto-falls back to CPU if driver incompatible)."
else
  echo "[INFO] No NVIDIA GPU detected — Automatic CPU UltraFast (libx264/libx265) fallback active."
fi

# 3. Install ONLY missing packages (NEVER installs/restarts nginx or reboots!)
apt-get update -y -qq
MISSING_PKGS=()
for pkg in curl ca-certificates gnupg git rsync ffmpeg sshfs fuse3 fonts-dejavu-core fonts-noto-core; do
  dpkg -s "${pkg}" >/dev/null 2>&1 || MISSING_PKGS+=("${pkg}")
done
if [[ ${#MISSING_PKGS[@]} -gt 0 ]]; then
  echo "[INFO] Installing missing packages: ${MISSING_PKGS[*]}"
  apt-get install -y --no-install-recommends "${MISSING_PKGS[@]}"
fi
# Optional Arabic font (non-fatal if unavailable on older repos)
apt-get install -y --no-install-recommends fonts-hosny-amiri >/dev/null 2>&1 || true

if ! command -v node >/dev/null 2>&1 || [[ "$(node -v | cut -d. -f1 | tr -d v)" -lt 22 ]]; then
  echo "[INFO] Installing Node.js 24 LTS..."
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
  apt-get install -y --no-install-recommends nodejs
fi

# 4. Clone or Update Source (Preserving storage/ database & uploads!)
mkdir -p "${INSTALL_DIR}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" 2>/dev/null && pwd || echo "")"
if [[ -n "${SCRIPT_DIR}" && -f "${SCRIPT_DIR}/package.json" && "${SCRIPT_DIR}" != "${INSTALL_DIR}" ]]; then
  rsync -a --exclude 'node_modules' --exclude 'server/node_modules' --exclude 'client/node_modules' --exclude 'storage/xiptv.db*' --exclude 'storage/hls' --exclude 'storage/cinema_cache' "${SCRIPT_DIR}/" "${INSTALL_DIR}/"
elif [[ ! -d "${INSTALL_DIR}/.git" ]]; then
  git clone "${REPO_URL}" "${INSTALL_DIR}"
else
  git -C "${INSTALL_DIR}" pull --ff-only || true
fi

cd "${INSTALL_DIR}"
npm install --no-audit --no-fund
npm --prefix server install --no-audit --no-fund
npm --prefix client install --no-audit --no-fund
npm --prefix client run build
npm --prefix server run build

# 5. Isolated Systemd Service (Only manages xiptv-studio — zero impact on other services)
cat >/etc/systemd/system/${SERVICE_NAME}.service <<EOF
[Unit]
Description=XIPTV STUDIO Enterprise Broadcast Playout System
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=${INSTALL_DIR}
Environment=NODE_ENV=production
Environment=PORT=${PORT}
Environment=XIPTV_STORAGE_DIR=${INSTALL_DIR}/storage
ExecStart=/usr/bin/node ${INSTALL_DIR}/server/dist/index.js
Restart=always
RestartSec=3
LimitNOFILE=65536

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable "${SERVICE_NAME}"
systemctl restart "${SERVICE_NAME}"

# 6. Safely allow ONLY our chosen port (NEVER resets/enables UFW or blocks existing ports!)
if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -qi "Status: active"; then
  ufw allow "${PORT}/tcp" >/dev/null 2>&1 || true
fi
if command -v iptables >/dev/null 2>&1; then
  iptables -C INPUT -p tcp --dport "${PORT}" -j ACCEPT 2>/dev/null || iptables -I INPUT -p tcp --dport "${PORT}" -j ACCEPT 2>/dev/null || true
fi

PUBLIC_IP="$(curl -fsS --max-time 4 https://api.ipify.org 2>/dev/null || hostname -I | awk '{print $1}')"

echo ""
echo "============================================================"
echo "  XIPTV STUDIO Installed & Running Safely (NO Reboot!)"
echo "  Panel URL:    http://${PUBLIC_IP}:${PORT}"
echo "  M3U Playlist: http://${PUBLIC_IP}:${PORT}/playlist.m3u"
echo "  XMLTV EPG:    http://${PUBLIC_IP}:${PORT}/epg.xml"
echo "  HLS Output:   http://${PUBLIC_IP}:${PORT}/live/<channel-slug>/index.m3u8"
echo "  TS Output:    http://${PUBLIC_IP}:${PORT}/live/<channel-slug>.ts"
echo "  Default Login: admin / xiptv2026 (Change immediately!)"
echo "============================================================"
