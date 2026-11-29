# Java 服务运维台

专用于 OpenCloudOS 9.4 上的 `finacial-management.service`，默认本地模拟模式，不修改现有 Java 服务和 GitHub Actions 发布流程。Node.js 22+，无第三方依赖，当前前端为原生 JavaScript/CSS，未引入 Vue。

## 本地启动

```sh
npm start
```

访问 http://127.0.0.1:3100 。页面标注模拟数据。测试：`npm test`。

## 当前功能

- systemd 进程状态、PID、cgroup 内存、自动重启次数和配置。
- 使用 `/usr/bin/curl --fail --silent --max-time 2` 检查 `http://127.0.0.1:8081/actuator/health`，不解析 JSON，也不额外限定 HTTP 200，与现有发布检查条件一致。
- 每轮采集结束 10 秒后再次采集；连续 3 次健康失败记录事件。
- journald 最近 200 行日志，每 10 秒刷新；支持当前日志关键词过滤、暂停刷新。
- 状态、InvocationID 或自动重启计数变化时记录运行事件及日志，最多保留 500 条到 DATA_DIR/events.json。
- 令牌鉴权；只读 API，不提供 Shell 或服务控制接口。

自动重启仍由已有 Java unit 的 Restart=on-failure / RestartSec=5 提供。此工具不修改 unit，不读取 Java 环境文件。没有外部消息告警、SSE、历史指标图表、登录账户和服务控制功能。

事件是采样记录，不保证捕获两次采样之间的全部退出。监控离线期间不会自动补齐事件。系统重启前日志是否保留取决于 journald 配置。日志包含的异常仅作为证据，不自动认定根因。当前读取 journal，不读取 `/www/wwwroot/finacial-management/logs/backend.log`；若应用只写文件，应另行接入文件日志。首次采样建立基线，不追溯故障。

## 服务器安装

确认 `/usr/bin/node` 为 Node.js 22+，且存在 `/usr/bin/curl`、`/usr/bin/systemctl`、`/usr/bin/journalctl`。将项目复制到 `/www/wwwroot/operation-maintence`。由管理员执行以下步骤（此仓库未执行服务器操作）：

```sh
sudo useradd --system --home-dir /www/wwwroot/operation-maintence --shell /sbin/nologin java-monitor
sudo install -m 600 /dev/null /etc/java-monitor.env
sudo sh -c 'echo MONITOR_TOKEN=$(openssl rand -hex 32) > /etc/java-monitor.env'
sudo cp deploy/java-monitor.service /etc/systemd/system/java-monitor.service
sudo systemctl daemon-reload
sudo systemctl enable --now java-monitor
sudo systemctl status java-monitor
```

服务通过 systemd-journal 组获得系统日志读取权限；HTTP API 固定读取目标 unit，不支持客户端指定 unit。目录和源码需对 java-monitor 用户可读。令牌存放在 root 可读的 `/etc/java-monitor.env`，不要提交仓库；管理员安全取得令牌后在页面输入，页面仅内存保存，不写浏览器存储。

建议使用 SSH 隧道访问：

```sh
ssh -L 3100:127.0.0.1:3100 your-user@your-server
```

然后访问本机 http://127.0.0.1:3100 。服务仅监听回环地址；若使用 Nginx，需自行配置 HTTPS 和访问控制，避免通过公网明文传输令牌和应用日志。不要将 MONITOR_MODE 设置为 demo 用于真实部署，否则模拟模式无鉴权。

## API

真实模式需请求头 `Authorization: Bearer <MONITOR_TOKEN>`。

- GET /api/status：采集状态；available=false 时旧字段不能视为当前状态。
- GET /api/logs：目标服务最近 200 行日志。
- GET /api/events：最近 500 条事件。

所有非 GET API 请求拒绝。日志读取失败返回错误，不用模拟数据代替。数据文件损坏会阻止启动，避免静默覆盖历史。

## 验收

先在非生产测试服务上验证进程退出、重启、健康检查失败及日志权限不足。不要为了测试在生产服务器杀死财务服务。本地测试验证模拟接口、令牌鉴权与只读限制；真实 Linux/systemd 接入需部署后验证。

## GitHub Actions 部署

推送 main 或提交 PR 自动运行 Node.js 22 测试。服务器安装 Node.js 22+ 后，在仓库 Settings → Secrets and variables → Actions 添加以下 Secrets（或放入 production Environment）：

- `SSH_HOST`：Linux 服务器地址，SSH 端口 22。
- `SSH_USER`：SSH 用户，需可免密码 sudo 执行工作流中的 install、tar 和 systemctl。
- `SSH_PRIVATE_KEY`：部署用户的 SSH 私钥。
- `SSH_KNOWN_HOSTS`：经可信渠道核对的服务器 SSH known_hosts 条目。

进入 Actions → Test and deploy → Run workflow，选择 main，测试成功后部署到 `/www/wwwroot/operation-maintence` 并重启 `java-monitor`。此流程不会重启 Java 业务服务。工作流自动初始化 systemd 服务，首次生成令牌并保留已有 `/etc/java-monitor.env`；生产数据保存在 `/var/lib/java-monitor`。当前部署为原地更新，失败时可选择旧版本代码重新部署，没有自动回滚。GitHub Pages 无法运行此 Node.js/systemd 后端。

Node 初始化脚本：在服务器上传完整项目后执行 `sudo bash templates/node-deploy/setup.sh`。可另设 Secret `SSH_PORT`，默认 22。Java 模板仅供参考，不能用于本项目部署。

main 分支推送将自动部署。服务器无需 git clone；GitHub Runner 经 SSH 上传代码并初始化服务。服务器需预装 `/usr/bin/node` 22+，部署账号需可免密码 sudo 执行初始化脚本。
