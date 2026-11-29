# 当前 Node 项目部署

实际工作流为 `.github/workflows/deploy.yml`，不需要复制 Java 的 deploy.yml。

1. 在目标 Linux 服务器安装 `/usr/bin/node`（22+），上传项目。
2. 工作流会上传源码并自动执行初始化脚本，已有令牌文件会保留。
3. 配置 production 的 SSH_HOST、SSH_USER、SSH_PRIVATE_KEY、SSH_KNOWN_HOSTS，以及可选 SSH_PORT（默认 22）。部署账号需要工作流所列命令的免密码 sudo 权限。
4. 在 Actions 手动运行 Test and deploy（main）。推送 main 自动测试并部署，PR 仅测试。

当前项目无第三方依赖，不需要 Maven、JAR 或 npm install。部署打包 Node 源码和 public，使用现有 java-monitor.service 启动 Node。名称中的 java 指被监控对象，并非运行时。

服务监听 127.0.0.1:3100。发布检查 systemd 状态和首页 HTTP；这不代表被监控 Java 服务健康。生产令牌在 /etc/java-monitor.env，事件数据在 /var/lib/java-monitor。当前原地更新，不提供 Java 模板中的自动回滚。

main 分支推送将自动部署。服务器无需 git clone；GitHub Runner 经 SSH 上传代码并初始化服务。服务器需预装 `/usr/bin/node` 22+，部署账号需可免密码 sudo 执行初始化脚本。
