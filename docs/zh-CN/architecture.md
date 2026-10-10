# 架构

## 目标

让多个智能体能并行开发而不互相踩脚。靠的是硬模块边界、极薄的共享契约层和自动化检查，而不是口头约定。

## 形态

模块化单体：一个 API 进程 + 一个 worker 进程，启动时从 `modules/` 组合。开发、联调、CI 成本低，同时每个模块都有
可执行的边界。

## 模块结构

每个模块导出一个 `AppModule`：

```ts
interface AppModule {
  name: ModuleName;
  migrationsDir: string;
  createPorts?(base, ports): Partial<Ports>;
  registerRoutes(app, ctx): void;
  createEventHandlers?(ctx): Record<string, EventHandler>;
}
```

组合根扫描 `modules/`，按 `MODULE_NAMES` 顺序构建端口，再注册路由和事件处理器。**没有共享注册表文件**，因此新增
模块不需要改动其他模块。

### 规则

1. 模块只允许 import `@logistics/contracts` 和 `@logistics/module-platform`（共享内核），不得 import 其他业务模块。
2. 模块只操作自己的 Postgres schema，不建跨 schema 外键。
3. 同步协作走端口（`contracts/src/ports.ts`），异步协作走领域事件（`contracts/src/events.ts`）。
4. 模块可以保存其他模块聚合的 ID，但不保存其数据；订单行保存货物名称属于有意为之的快照。

## 契约

`contracts/` 归架构师所有，模块智能体只读。包括 DTO（zod）、事件名与负载、端口接口、角色与权限、通用错误与分页。
契约变更默认必须向后兼容；破坏性变更需要 `type/contract` issue、版本号提升和架构师批准。

## 持久化

一个数据库，每个模块一个 schema。迁移是 `modules/<name>/db/migrations/` 下的纯 SQL，按文件名顺序执行，已执行的
记录在 `public._migrations`。金额用整数最小单位 + 币种；时间用 `timestamptz`；日期用 `date`；每张表都有
`tenant_id`。

## 事件与 outbox

生产者在状态变更的同一事务里写 `platform.outbox`。`apps/worker` 用 `for update skip locked` 拉取到期事件，调用
所有 handler，记录成功或指数退避。handler 必须幂等。

当前链路：

```
order.created / order.allocated / order.shipped
shipment.delivered -> orders 标记订单已签收
                   -> outbound 标记 shipment 已签收
                   -> billing 生成运费
```

## 多租户

单库、模块 schema 共享、每行带 `tenant_id`。JWT 携带租户，端口和事件显式传 `tenantId`。客户门户按 `customer_id`
隔离，客户只能看到自己的订单。

## 认证

`platform` 负责用户、角色、权限。密码用 scrypt（`modules/platform/src/password.ts`）。登录签发 12 小时 HS256 JWT。
API 每个请求解析 principal，模块用 `requirePermission(...)` 守卫。客户账号还要求 `customer_status = 'active'` 且
已绑定 `customer_id`。

## 前端

两个独立 Vite 应用，共用包：

- `packages/ui-kit`：MUI 主题、AppShell、Page、DataTable、StatusChip、语言切换
- `packages/i18n`：i18n 内核、公共词条、三语
- `packages/api-client`：类型化 HTTP 客户端

功能路由用 `import.meta.glob` 自动收集，因此没有共享路由表需要多人同时改。词条放在功能目录下
（`features/<name>/i18n/{en,zh-CN,ja}.json`），启动时合并，CI 校验三语一致。内部后台和客户门户是两个独立应用，
分别归属不同智能体，前端工作不会集中到一个人身上。

## API 约定

- 统一前缀 `/api/v1`，JSON，Bearer token。
- 错误体：`{ "error": { "code", "message", "details" } }`。
- 分页：`{ items, page, pageSize, total }`。
- 公开接口只有 `GET /api/v1/public/tracking/:waybillNo`。
- 健康检查：`GET /health`。
