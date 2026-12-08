# ADR 0006：开发、CI 与本地运维

状态：已接受，2026-12-09

## 背景

整个项目跑在一台工作站上：Forgejo、它的 Actions runner、Postgres、API、worker 和两个 Vite 应用。环境必须可复现，
同时不能把机器变成手工维护的雪花。

## 决定

### 开发环境

- `flake.nix` 固定 Node 24、Postgres 18 客户端、Playwright 浏览器和常用工具，入口是 `nix develop`。
- 依赖在仓库根目录通过 npm workspaces 安装。
- API 与两个前端作为本地进程运行，日常开发不需要 Docker。

### 基础设施

- Forgejo 17 与 `forgejo-runner` v12 位于 `~/Dockers/Forgejo/docker-compose.yml`。
- runner 与 Forgejo 共享 compose 网络，使 job 容器能解析 `forgejo:3000`；CI 的数据库服务容器由每个 job 在该网络上创建。
- **runner 并发度为 1。** 共享网络下两个并发 job 会注册相同的 `postgres` 服务别名，可能连到对方的数据库；串行执行消除了
  这类不稳定，本地 CI 的延迟可以接受。
- 应用数据库复用现有 `pgsql` 容器，库名 `logistics`，角色 `logistics_app`，不再新建数据库服务。

### 端口

| 服务 | 端口 |
| --- | --- |
| Forgejo web / SSH | 8420 / 8422 |
| Postgres | 5432 |
| API | 18082 |
| 内部后台（Vite） | 18080 |
| 客户门户（Vite） | 18081 |
| Mailpit | 18025 |

### 密钥

- Forgejo 账号与 token 存在 `~/.config/logistics-agents/credentials.env`（0600），不进仓库。
- JWT secret 的默认值仅用于开发，非本地环境必须覆盖。
- 智能体通过 `scripts/forgejo.sh` 按克隆的 git 身份读取 token。

### 数据与备份

- Forgejo 数据在 `forgejo-data` 卷。
- 应用数据在 `pgsql` 卷，逻辑备份用 `pg_dump -U satori logistics`。
- `/var/tmp/GitHub/logistics-tms/docs-zh` 只是视图，不是备份。

## 影响

- CI 任务会排队。如果以后要并行，需要给 runner 独立网络，并用可解析的主机名暴露 Forgejo，而不是共享 `forgejo_default`。
- 新机器只需要 Docker、Nix、compose 文件、凭据文件和这个仓库。
