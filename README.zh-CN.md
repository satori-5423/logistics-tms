# 物流管理系统

[English](README.md) | [简体中文](README.zh-CN.md) | [日本語](README.ja.md)

模块化的物流管理系统（TMS + WMS）：订单接入、仓储作业、运输、轨迹、计费、报表，以及内部运营后台、客户门户和司机 PWA。

核心内部功能已基本完成并进入维护阶段（最新标签 `v1.16.0`）。剩余 open issue 均为外部/第三方集成，待供应商选型与凭证就绪后再启动；参见[维护说明](docs/maintenance.md)与[版本发布](docs/releases.md)。

本项目由 AI 智能体在人工架构评审下开发。

## 界面截图

<table>
  <tr>
    <td width="38%"><img src="docs/screenshots/admin-dashboard.png" alt="运营后台仪表盘" width="100%" /></td>
    <td width="38%"><img src="docs/screenshots/customer-orders.png" alt="客户门户订单列表" width="100%" /></td>
    <td width="24%" align="center"><img src="docs/screenshots/driver-task-detail.png" alt="司机 PWA 运单详情" width="100%" /></td>
  </tr>
  <tr>
    <td align="center"><sub>运营后台</sub></td>
    <td align="center"><sub>客户门户</sub></td>
    <td align="center"><sub>司机 PWA</sub></td>
  </tr>
</table>

## 技术栈

| 层 | 选型 |
| --- | --- |
| 运行时 | Node.js 24（在 `flake.nix` 中声明） |
| 后端 | TypeScript、Fastify 5、zod、Postgres 18 |
| 前端 | React 19、MUI 7（Material Design）、TanStack Router/Query、Vite |
| 国际化 | react-i18next，英文 / 简体中文 / 日文 |
| 测试 | Vitest（单元、集成、axe 无障碍）、Playwright（浏览器端到端与视觉回归）、k6 压测 |
| CI | Forgejo Actions：`npm run check`、边界/密钥/路由检查、前端构建预算、迁移与种子数据冒烟 |

## 目录

```
contracts/          共享 DTO、事件、端口、权限
modules/
  platform/         租户、用户、认证、审计、outbox、单号序列、文件、通知
  mdm/              客户、仓库、承运商、货物、司机与商品主数据
  orders/           销售订单、生命周期、越库直发、模板与导入
  inbound/          库存、收货、分配、锁定、退货、序列号与套装
  outbound/         发运、拣货/打包、发运与交接
  transport/        运单、承运商分配与配送窗口
  tracking/         轨迹事件、POD、异常、索赔与公开查件
  billing/          运费、费率卡、对账单、发票与应收账款
  reporting/        事件驱动的读模型、报表、导出与自定义报表
apps/
  api/              组合根、HTTP 层
  worker/           outbox 消费者
  admin-web/        内部运营后台（MUI）
  customer-web/     客户门户与公开查件（MUI）
  driver-web/       司机 PWA（MUI）
packages/
  api-client/       类型化 HTTP 客户端
  ui-kit/           MUI 主题、布局与通用组件
  i18n/             国际化核心与公共词条
e2e/                Playwright 端到端与视觉测试
docs/               架构、ADR、模块规格、运维与测试文档
scripts/            迁移、种子数据、边界/三语/ASCII/密钥/路由/预算检查与演练脚本
```

## Docker 演示

最快看到演示账号和种子数据的方式：

```sh
docker compose up --build
```

- 管理端：http://localhost:18080
- 客户门户：http://localhost:18081
- 司机 PWA：http://localhost:18083
- API：http://localhost:18082
- `docker compose down -v` 会删除数据库和上传文件卷

`migrate` 服务会执行全部 `modules/*/db/migrations/*.sql`，然后加载
[`db/demo.sql`](db/demo.sql) 中的演示数据；`npm run db:seed` 使用同一份数据。

浏览器冒烟测试（`npm run test:e2e`）默认使用刚初始化的种子数据，因此会匹配首页上的种子订单号与运单号。请在干净数据库上运行：

```sh
docker compose down -v
docker compose up -d --build
nix develop -c npm run test:e2e
```

## 快速开始

```sh
nix develop            # 工具链在 flake.nix 中声明
npm install
npm run db:migrate     # 执行 modules/*/db/migrations/*.sql
npm run db:seed        # 演示租户、用户、主数据与库存

npm run dev:api        # http://127.0.0.1:18082
npm run dev:worker     # outbox 消费者
npm run dev:admin      # http://127.0.0.1:18080
npm run dev:customer   # http://127.0.0.1:18081
npm run dev:driver     # http://127.0.0.1:18083
```

`npm run check` 会执行类型检查、模块边界检查、三语词条一致性、ASCII 检查、密钥扫描、路由清单检查和 Vitest 测试。CI 还会检查前端构建体积预算，并运行迁移与种子数据冒烟测试。端到端、视觉、压测、无障碍与备份演练命令见[测试文档](docs/testing.md)。

## 演示账号

| 账号 | 密码 | 角色 |
| --- | --- | --- |
| `admin` | `Admin#2026` | 管理员 |
| `staff` | `Staff#2026` | 运营 |
| `warehouse` | `Warehouse#2026` | 仓库 |
| `finance` | `Finance#2026` | 财务 |
| `customer` | `Customer#2026` | 客户（已绑定 Aurora Retail） |
| `driver` | `Driver#2026` | 司机（已分配 `WB-2026-000001`） |

客户门户支持自助注册。新账号为 `pending` 状态，在工作人员把它绑定到客户档案之前看不到任何业务数据。

## 主干流程

种子数据支持完整链路：

1. 在后台创建订单（或通过订单 API 创建）；
2. 分配库存（入库模块）；
3. 发运（生成 shipment 与运单），或使用越库直发一次请求完成匹配到货的收货与发货；
4. 追加轨迹事件直到 `DELIVERED`（后台、司机 PWA 或承运商集成）；
5. outbox worker 将订单标记为已签收，计费模块生成运费，报表模块更新事实数据；
6. 运单号可在 `/track/<waybillNo>` 免登录查询。

## 维护阶段

- 保持 `main` 为绿：`TMPDIR=/var/tmp/nix-shell nix develop -c npm run check`。
- 修复使用功能分支和 PR，由架构师 squash 合并；根 README 与 `docs/` 由架构师维护。
- 第三方/外部集成保持 blocked/暂缓；当前无内部 backlog。
- 自动化仅保留日常维护项（CI 容器清理、nix 临时目录清理、GitHub 镜像）；开发用 dispatcher 与 idle pump 已移除。

## 文档

- [架构](docs/architecture.md)
- [维护说明](docs/maintenance.md)
- [版本发布](docs/releases.md)
- [开发流程](docs/workflow.md)
- [测试](docs/testing.md)
- [值班手册](docs/ops/on-call.md)
- [分页规范](docs/pagination.md)
- [HTTP 路由清单](docs/route-inventory.md)
- [ADR](docs/adr/)
- [模块规格](docs/modules/)
