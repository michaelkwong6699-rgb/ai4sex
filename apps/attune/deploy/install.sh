#!/usr/bin/env bash
# 知音 Attune — one-command install on a fresh Ubuntu 22.04 / 24.04 server (x86_64 or ARM, e.g. Oracle Cloud Always Free).
#
# Usage (run inside the unzipped "attune" folder):
#   sudo bash deploy/install.sh                       # no domain yet: gives you a free temporary https://xxx.trycloudflare.com address
#   sudo bash deploy/install.sh --domain live.example.com   # with your own domain (or a free xxx.duckdns.org name): automatic HTTPS
#
# What it does: installs Node.js 22 + ffmpeg, builds the app into /opt/attune, creates a background service
# that restarts automatically, and puts HTTPS in front of it (Caddy for a domain, or a Cloudflare quick tunnel).
set -euo pipefail

DOMAIN=""
while [ $# -gt 0 ]; do
  case "$1" in
    --domain) DOMAIN="${2:-}"; shift 2 ;;
    *) echo "Unknown option: $1"; exit 1 ;;
  esac
done

if [ "$(id -u)" -ne 0 ]; then echo "Please run with sudo: sudo bash deploy/install.sh"; exit 1; fi
SRC="$(cd "$(dirname "$0")/.." && pwd)"
APP=/opt/attune
ARCH="$(dpkg --print-architecture)"   # amd64 or arm64

echo "==> 1/6 System packages (curl, ffmpeg, subtitle fonts)"
apt-get update -y
DEBIAN_FRONTEND=noninteractive apt-get install -y curl ca-certificates gnupg ffmpeg rsync fonts-noto-cjk fonts-noto-core  # fonts: burned-in subtitles in CJK, Thai and Latin scripts

echo "==> 2/6 Node.js 22"
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  DEBIAN_FRONTEND=noninteractive apt-get install -y nodejs
fi
node -v

echo "==> 3/6 Copy and build the app in $APP"
id attune >/dev/null 2>&1 || useradd --system --home "$APP" --shell /usr/sbin/nologin attune
mkdir -p "$APP"
rsync -a --delete --exclude node_modules --exclude data --exclude web/dist "$SRC"/ "$APP"/
cd "$APP"
npm install --no-audit --no-fund
npm run build
mkdir -p "$APP/data"

# settings file: random secret (encrypts upstream API keys) + the first admin account
if [ ! -f /etc/attune.env ]; then
  ADMIN_PW="$(head -c 18 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 16)"
  cat > /etc/attune.env <<EOF
PORT=3000
DATA_DIR=$APP/data
APP_SECRET=$(head -c 48 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 48)
ADMIN_EMAIL=admin@example.com
ADMIN_PASSWORD=$ADMIN_PW
EOF
  chmod 600 /etc/attune.env
  echo "$ADMIN_PW" > /root/attune-admin-password.txt; chmod 600 /root/attune-admin-password.txt
fi
chown -R attune:attune "$APP"

echo "==> 4/6 Background service"
cat > /etc/systemd/system/attune.service <<EOF
[Unit]
Description=Attune (知音) digital human platform
After=network-online.target
Wants=network-online.target

[Service]
EnvironmentFile=/etc/attune.env
WorkingDirectory=$APP
ExecStart=$(command -v node) server/index.js
User=attune
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable --now attune
sleep 3
systemctl is-active --quiet attune && echo "    attune is running on port 3000" || { journalctl -u attune -n 40 --no-pager; exit 1; }

# Oracle Cloud Ubuntu images block ports 80/443 in iptables by default
if [ -n "$DOMAIN" ] && [ -f /etc/iptables/rules.v4 ] && command -v iptables >/dev/null; then
  iptables -C INPUT -p tcp --dport 80 -j ACCEPT 2>/dev/null || iptables -I INPUT 5 -p tcp --dport 80 -j ACCEPT
  iptables -C INPUT -p tcp --dport 443 -j ACCEPT 2>/dev/null || iptables -I INPUT 5 -p tcp --dport 443 -j ACCEPT
  command -v netfilter-persistent >/dev/null && netfilter-persistent save || true
fi

if [ -n "$DOMAIN" ]; then
  echo "==> 5/6 HTTPS for $DOMAIN with Caddy (automatic certificate)"
  if ! command -v caddy >/dev/null; then
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
    apt-get update -y && DEBIAN_FRONTEND=noninteractive apt-get install -y caddy
  fi
  cat > /etc/caddy/Caddyfile <<EOF
$DOMAIN {
  encode gzip
  reverse_proxy 127.0.0.1:3000
}
EOF
  systemctl reload caddy || systemctl restart caddy
  PUBLIC="https://$DOMAIN"
else
  echo "==> 5/6 Free temporary HTTPS address (Cloudflare quick tunnel, no account needed)"
  if ! command -v cloudflared >/dev/null; then
    curl -fsSL -o /tmp/cloudflared.deb "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-$ARCH.deb"
    dpkg -i /tmp/cloudflared.deb
  fi
  cat > /etc/systemd/system/attune-tunnel.service <<EOF
[Unit]
Description=Attune temporary public address (Cloudflare quick tunnel)
After=attune.service

[Service]
ExecStart=$(command -v cloudflared) tunnel --no-autoupdate --url http://127.0.0.1:3000
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF
  systemctl daemon-reload
  systemctl enable --now attune-tunnel
  PUBLIC=""
  for _ in $(seq 1 30); do
    PUBLIC="$(journalctl -u attune-tunnel --no-pager -o cat | grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' | tail -1 || true)"
    [ -n "$PUBLIC" ] && break; sleep 2
  done
fi

echo "==> 6/6 Done"
echo
echo "  Open:            ${PUBLIC:-'(tunnel address not found yet: run  journalctl -u attune-tunnel | grep trycloudflare)'}"
if [ -f /root/attune-admin-password.txt ]; then
  echo "  Admin login:     admin@example.com  /  $(cat /root/attune-admin-password.txt)   (saved in /root/attune-admin-password.txt — change it after login)"
fi
echo "  Next step:       Admin → Settings → Public URL = ${PUBLIC:-the https address above}"
if [ -z "$DOMAIN" ]; then
  echo "  Note:            the trycloudflare address changes whenever the tunnel restarts; update Public URL when it does."
  echo "                   Show the current address:  journalctl -u attune-tunnel | grep trycloudflare | tail -1"
fi
echo "  Logs:            journalctl -u attune -f"
echo "  Backup:          copy $APP/data (database, uploads) AND /etc/attune.env (APP_SECRET decrypts the saved API keys)."
