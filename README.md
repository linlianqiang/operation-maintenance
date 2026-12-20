# Java 服务运维台

面向 OpenCloudOS 9.4 上的 systemd Java 服务，当前监听两个单元：`finacial-management.service`（财务，8081）和 `xin-pi-zhi-backend.service`（8082）。默认本地模拟模式，不修改现有 Java 服务和 GitHub Actions 发布流程。Node.js 22+，无第三方依赖，当前前端为原生 JavaScript/CSS，未引入 Vue。

## 本地启动

```sh
npm start
```

访问 http://127.0.0.1:3100 。页面标注模拟数据。测试：`npm test`。

## 当前功能

- systemd 进程状态、PID、cgroup 内存、自动重启次数和配置。
- 监听清单由根目录 `services.json` 维护：每项 `{id,label,unit,port,health,note}`。`unit` 必须是本机 unit 名，`health` 只允许 `127.0.0.1` / `localhost` 回环地址；文件非法会阻止启动。页面只展示清单内的服务，不能自行增删。
- 使用 `/usr/bin/curl --fail --silent --max-time 2 -w %{time_total}` 检查各服务的 `/actuator/health`，同时记录响应耗时；不解析 JSON，也不额外限定 HTTP 200，与现有发布检查条件一致。
- 每轮采集结束 10 秒后再次采集（逐个服务串行）；每个服务连续 3 次健康失败记录事件。
- 从 `ExecMainStartTimestamp` 计算已连续运行时长，用 `--timestamp=unix` 取时间戳，避免时区解析歧义。
- 内存每分钟记一个采样点，保留 1440 点（约 24 小时），落盘到 DATA_DIR/memory.json，部署重启后曲线不丢。
- 页面对每个服务给出一条结论（绿/黄/红）和一句人话解释，判据见下文"怎么判断稳定"。
- journald 最近 200 行日志，每 10 秒刷新；支持当前日志关键词过滤、暂停刷新、切换服务，并统计 ERROR/WARN/异常堆栈行数。
- 状态、InvocationID 或自动重启计数变化时记录运行事件及日志，事件带 service 标识，最多保留 500 条到 DATA_DIR/events.json。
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

- GET /api/services：监听清单（id、label、unit、port、note、health）。
- GET /api/status[?service=id]：该服务的采集状态；不带参数返回清单第一个。包含 `uptimeSeconds`、`startAt`、`health.latencyMs`、`memoryMB`、`memoryTrend`。available=false 时旧字段不能视为当前状态。
- GET /api/metrics[?service=id]：内存采样序列 `{unit:'MB', series:[[毫秒时间戳, MB],…], trend:{points,min,max,first,last,deltaMB,deltaPct,spanHours}}`。
- GET /api/logs[?service=id]：该服务最近 200 行日志。
- GET /api/events[?service=id]：该服务最近事件（全库最多 500 条）。

所有非 GET API 请求拒绝。`service` 不在清单内返回 404。日志读取失败返回错误，不用模拟数据代替。数据文件或 `services.json` 损坏会阻止启动，避免静默覆盖历史。

## 怎么判断稳定

`NRestarts` 只是结果指标，而且会归零（`systemctl restart`、部署重启都会清零），不能单独看。页面的结论条按下面的顺序判定，命中第一条即停止，所以"红/黄"总是给出最需要先处理的那个原因：

1. 采集不可用 → 红：读不到 systemd 状态，先查权限和 unit 名。
2. `ActiveState=failed` → 红：进程没在跑。
3. 非 `active/running` → 黄。
4. 健康检查失败 → 黄，并显示连续失败次数。
5. `NRestarts > 0` → 黄：曾被 systemd 自动拉起。
6. 已运行时长 < 1 小时 → 黄：最近重启过（此时 NRestarts 很可能仍是 0）。
7. 24 小时内存涨幅 ≥ 10% 且 ≥ 20 MB → 黄：疑似内存泄漏。
8. 其余 → 绿：已连续运行、健康通过、无自动重启。

真正能说明"这段时间是稳的"的组合是：InvocationID 一直没变（等价于没重启）+ 连续几天结论为绿 + 事件库无新增 + 内存曲线平坦或缓慢小涨 + 日志里没有新增异常类型。反过来，最该警觉的不是"重启次数变大"，而是"已运行时长突然变成几分钟但重启次数仍是 0"。

已知盲区：事件是 10 秒采样，两次采样之间的崩溃并自愈抓不到；健康检查只看 HTTP 成功与否，不代表业务接口可用；没有外部告警通道，监控自己挂掉时只能靠页面看到数据过期提示。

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

## 令牌

令牌只存在于服务器的 `/etc/java-monitor.env`（600，属主 root），由 `openssl rand -hex 32` 生成，通过 systemd `EnvironmentFile` 注入进程。仓库、文档和前端都不保存令牌。

直接访问（SSH 隧道或本机）时在页面「访问令牌」填入：

```sh
sudo cat /etc/java-monitor.env
# 或从进程环境读取
sudo tr '\0' '\n' < /proc/$(systemctl show -p MainPID --value java-monitor)/environ | grep MONITOR_TOKEN
```

页面只在内存中保存令牌，不写浏览器存储。

轮换令牌（同时更新 nginx 注入值，见下节）：

```sh
sudo sh -c 'printf "MONITOR_TOKEN=%s\n" "$(openssl rand -hex 32)" > /etc/java-monitor.env'
sudo systemctl restart java-monitor
sudo /www/server/nginx/sbin/nginx -s reload    # 仅在使用 nginx 注入时需要
```

常见 401 原因：令牌复制不完整；nginx 未透传 `Authorization`；或改过 `/etc/java-monitor.env` 但没重启 `java-monitor`。

## Nginx 接入：登录即自动带令牌

推荐做法是把鉴权移到 nginx：浏览器用 HTTP Basic Auth 登录一次，nginx 把令牌写进请求头转发，页面就不必再手输令牌，令牌也不再经由浏览器和 URL 传输。后端令牌校验保留，绕过 nginx 直连 3100 仍需令牌，等于双层。

```nginx
location /operation-maintence/ {
    auth_basic "monitor";
    auth_basic_user_file /www/server/pass/monitor.htpasswd;
    proxy_set_header Authorization "Bearer <MONITOR_TOKEN>";
    proxy_pass http://127.0.0.1:3100/;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

生成账号（服务器可能没有 `htpasswd`，可直接用 openssl 的 apr1）：

```sh
sudo install -d -m 750 -o root -g www /www/server/pass
printf 'monitor:%s\n' "$(openssl passwd -apr1 '你的密码')" | sudo tee /www/server/pass/monitor.htpasswd
sudo chown root:www /www/server/pass/monitor.htpasswd && sudo chmod 640 /www/server/pass/monitor.htpasswd
```

要点与坑：

- `proxy_set_header Authorization` 会覆盖浏览器发来的 `Authorization: Basic ...`，也覆盖前端发出的空 `Bearer`，所以页面填不填令牌都能出数据。
- nginx 的 worker 以 `www` 运行，密码文件必须对它可读，否则 `auth_basic` 直接返回 500（错误日志为 `open() ... Permission denied`）。目录 750 root:www、文件 640 root:www。
- 宝塔面板托管的 nginx 通常不由 systemd 拉起（`systemctl reload nginx` 会报 not active），重载用 `/www/server/nginx/sbin/nginx -s reload`，先 `-t` 验证。
- 面板改站点配置可能重写 `web.conf`，改完保留备份，或在面板「网站 → 配置文件」里改同一处。
- 只加在 `/operation-maintence/` 这个 location 内，同站点的其它 location 不受影响。

## 新增监听服务

编辑服务器上的 `/www/wwwroot/operation-maintence/services.json`，追加一项后重启：

```json
{"id":"example","label":"示例服务","unit":"example.service","port":8090,"health":"http://127.0.0.1:8090/actuator/health","note":"Java 21"}
```

```sh
sudo systemctl restart java-monitor
```

要求：`id` 唯一且为小写字母/数字/连字符；`unit` 必须是本机真实存在的 systemd unit；`health` 只允许回环地址，可留空表示不做健康检查；`java-monitor` 用户需能读 journal（已在 unit 中加入 `SupplementaryGroups=systemd-journal`）。不需要改代码，也不需要改 systemd unit。
