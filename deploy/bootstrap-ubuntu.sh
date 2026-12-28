#!/usr/bin/env bash
# First-time setup of a fresh Ubuntu 22.04 / 24.04 server. Run once, as root:
#   curl -fsSL <this file> | sudo bash        or copy it over and:  sudo bash deploy/bootstrap-ubuntu.sh
# It installs Docker, turns on a firewall (only SSH, 80, 443), adds automatic security updates,
# fail2ban (blocks repeated wrong SSH logins) and a swap file on small servers.
set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then echo "run as root (sudo)" >&2; exit 1; fi

export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y ca-certificates curl git ufw fail2ban unattended-upgrades

# Docker (official install script)
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sh
fi
systemctl enable --now docker

# Swap: on a server with 2 GB RAM or less, memory spikes (Chrome renders PDFs) must not kill containers
if [ "$(swapon --show --noheadings | wc -l)" -eq 0 ] && [ "$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)" -lt 3000 ]; then
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

# Firewall. NOTE: Docker publishes ports around ufw, so only Caddy's ports are published in the compose file.
ufw default deny incoming
ufw default allow outgoing
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 443/udp
ufw --force enable

systemctl enable --now fail2ban
dpkg-reconfigure -f noninteractive unattended-upgrades

echo
echo "Done. Next: clone the project, create .env and run docker compose (see docs/DEPLOY.md)."
