# 物流管理系统

一个模块化的物流管理系统：订单接入、仓储作业、运输、轨迹、计费，以及内部运营后台和客户门户。开发流程效仿
Linux 内核：总设计师负责契约与集成，每个业务模块由专属智能体维护，且只能在属于自己的目录内改动。

## 技术栈

| 层 | 选型 |
| --- | --- |
| 运行时 | Node.js 24（在 `flake.nix` 中声明） |
| 后端 | TypeScript、Fastify 5、zod、Postgres 18 |
| 前端 | React 19、MUI 7（Material Design）、TanStack Router/Query、Vite |
| 国际化 | react-i18next，英文 / 简体中文 / 日文 |
| 测试 | Vitest；端到端用 Playwright（后续） |
| CI | Forgejo Actions（`forgejo-runner`） |

## 目录

```
contracts/          共享 DTO、事件、端口、权限（架构师所有）
modules/            各业务模块，各自独占一个 Postgres schema
apps/               api / worker / 内部后台 / 客户门户
packages/           api-client / ui-kit / i18n
docs/               架构、流程、ADR、模块规格、智能体说明
scripts/            迁移、种子数据、边界检查、i18n 检查、文档镜像
```

模块之间不 import 彼此代码、不读彼此的表，只通过 `contracts/` 中的端口（同步）和领域事件（异步）协作。

## 快速开始

```sh
nix develop
npm install
npm run db:migrate
npm run db:seed

npm run dev:api        # http://127.0.0.1:18082
npm run dev:worker     # outbox 消费者
npm run dev:admin      # http://127.0.0.1:18080
npm run dev:customer   # http://127.0.0.1:18081
```

`npm run check` 会执行类型检查、模块边界检查、三语词条一致性检查和单元测试。

## 演示账号

| 账号 | 密码 | 角色 |
| --- | --- | --- |
| `admin` | `Admin#2026` | 管理员 |
| `staff` | `Staff#2026` | 运营 |
| `warehouse` | `Warehouse#2026` | 仓库 |
| `finance` | `Finance#2026` | 财务 |
| `customer1` | `Customer#2026` | 客户（已绑定 Aurora Retail） |

客户门户支持自助注册。新账号为 `pending` 状态，在工作人员把它绑定到客户档案之前看不到任何业务数据。

## 已跑通的主干流程

1. 后台创建订单；
2. 分配库存（入站模块）；
3. 发运（生成 shipment 与运单）；
4. 追加轨迹直到 `DELIVERED`；
5. outbox worker 将订单标记为已签收，计费模块生成运费；
6. 运单号可在 `/track/<waybillNo>` 免登录查询。

## 文档

- [架构](architecture.md)
- [开发流程](workflow.md)
- [模块归属](../ownership.json)
- [ADR](adr/)
- [模块规格](modules/)

中文文档镜像：`/var/tmp/GitHub/logistics-tms/docs-zh`（由 `npm run docs:mirror` 生成）。
