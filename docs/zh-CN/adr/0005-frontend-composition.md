# ADR 0005：没有共享路由表的前端组合

状态：已接受，2026-12-09

## 背景

多个前端智能体在同一应用上工作。若路由表和词条文件是共享的，他们的工作会被串行化并不断冲突。

## 决定

- 两个应用：`apps/admin-web`（内部后台）、`apps/customer-web`（客户门户）
- 共享包：`ui-kit`（MUI 主题、外壳、通用组件）、`i18n`（内核 + 公共词条）、`api-client`
- 功能代码在 `features/<name>/`，自己导出路由，用 `import.meta.glob` 自动收集，没有共享路由表
- 词条跟功能走（`features/<name>/i18n/{en,zh-CN,ja}.json`），启动时合并，CI 校验一致

## 影响

- 新增功能只动自己的目录
- 外壳（`main.tsx`、`router.tsx`、`auth.tsx`）归 ui-kit 智能体，功能智能体不改
- MUI 主题是 Material Design 令牌的唯一入口
