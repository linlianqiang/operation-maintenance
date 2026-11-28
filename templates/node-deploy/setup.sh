#!/usr/bin/env bash
set -euo pipefail
[[ $EUID == 0 ]] || { echo '请以 root 执行'; exit 1; }
cd "$(dirname "$0")/../.."
/usr/bin/node -e 'if(Number(process.versions.node.split(".")[0])<22)process.exit(1)'
for cmd in curl systemctl journalctl openssl; do command -v "$cmd" >/dev/null; done
id java-monitor >/dev/null 2>&1 || useradd --system --home-dir /www/wwwroot/operation-maintence --shell /sbin/nologin java-monitor
install -d -m 755 /www/wwwroot/operation-maintence
if [[ ! -e /etc/java-monitor.env ]]; then
  (umask 077; printf 'MONITOR_TOKEN=%s\n' "$(openssl rand -hex 32)" > /etc/java-monitor.env)
fi
install -m 644 deploy/java-monitor.service /etc/systemd/system/java-monitor.service
systemctl daemon-reload
systemctl enable java-monitor
echo '初始化完成，未启动服务。请通过 GitHub Actions 发布。'
