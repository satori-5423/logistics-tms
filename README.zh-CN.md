# 物流管理系统

[English](README.md) | [简体中文](README.zh-CN.md) | [日本語](README.ja.md)

模块化的物流管理系统：订单接入、仓储作业、运输、轨迹、计费，以及内部运营后台和客户门户。架构采用类似 Linux 内核的
协作方式：由一名总设计师负责契约与集成，每个业务模块由专属智能体实现，且只能修改自己模块内的文件。

## 技术栈

| 层 | 选型 |
| --- | --- |
| 运行时 | Node.js 24（在 `flake.nix` 中声明） |
| 后端 | TypeScript、Fastify 5、zod、Postgres 18 |
| 前端 | React 19、MUI 7（Material Design）、TanStack Router/Query、Vite |
| 国际化 | react-i18next，英文 / 简体中文 / 日文 |
| 测试 | Vitest（单元），端到端计划使用 Playwright |
| CI | Forgejo Actions（`forgejo-runner`） |

## 目录

```
contracts/          共享 DTO、事件、端口、权限（架构师所有）
modules/
  platform/         租户、用户、认证、审计、outbox、单号序列
  mdm/              客户、仓库、承运商、货物
  orders/           销售订单与状态机
  inbound/          库存、收货、分配
  outbound/         发运
  transport/        运单与承运商分配
  tracking/         轨迹事件、公开查件
  billing/          运费（演示用固定费率）
apps/
  api/              组合根、HTTP 层
  worker/           outbox 消费者
  admin-web/        内部运营后台（MUI）
  customer-web/     客户门户与公开查件（MUI）
packages/
  api-client/       类型化 HTTP 客户端
  ui-kit/           MUI 主题、布局与通用组件
  i18n/             国际化内核与公共词条
docs/               架构、流程、ADR、模块规格、智能体说明
scripts/            迁移、种子数据、边界/三语/文档检查
```

每个模块独占一个 Postgres schema（`platform`、`mdm`、`orders`、`inbound`、`outbound`、`transport`、`tracking`、
`billing`）。模块之间不 import 彼此代码、不读彼此的表，只通过 `contracts/` 中声明的端口和领域事件协作。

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

## 主干流程

种子数据支持完整链路：

1. 在后台创建订单；
2. 分配库存（入库模块）；
3. 发运（生成 shipment 与运单）；
4. 追加轨迹事件直到 `DELIVERED`；
5. outbox worker 将订单标记为已签收，计费模块生成运费；
6. 运单号可在 `/track/<waybillNo>` 免登录查询。

## 文档

- [架构](docs/architecture.md)
- [开发流程](docs/workflow.md)
- [模块归属](docs/ownership.json)
- [ADR](docs/adr/)
- [模块规格](docs/modules/)
- [智能体说明](docs/agents/)

中文文档镜像：`/var/tmp/GitHub/logistics-tms/docs-zh`。翻译文件不在仓库内；`npm run docs:mirror` 会报告缺失或过期的镜像。
仓库本身保持英文。
