# 开发流程

## 角色

| 账号 | 角色 |
| --- | --- |
| `satori-5423` | 项目所有者、组织 Owner，可审阅任何内容 |
| `logistics-architect` | 总设计师：契约、平台、API/worker 外壳、CI、分诊、审阅、合并 |
| `logistics-agent-<module>` | 单个后端模块的维护者 |
| `logistics-agent-ui-*` / `logistics-agent-i18n` | 前端与国际化维护者 |

只有 `logistics-architect` 能合并；其他账号只能提 PR。

## 工作项来源

所有工作项都在 Forgejo issues 里，不维护额外表格。

- 标签：`type/feature`、`type/bug`、`type/contract`、`type/decoupling`、`type/tech-debt`；`mod/<module>`；
  `status/triage`、`status/ready`、`status/blocked`、`status/review`；`p0`..`p3`
- 里程碑：`M0 Bootstrap`、`M1 Core`、`M2 Operations`、`M3 Billing & Analytics`、`M4 Hardening`
- 每个 issue 写清验收标准和所属模块，由架构师指派给对应智能体
- PR 描述写 `Closes #<issue>`，合并后自动关闭

## 工作目录

`~/Projects/GitHub/logistics-tms` 是架构师在 `main` 上的主工作区。

各模块智能体使用独立克隆，放在 `/var/tmp/GitHub/logistics-tms/agents/<账号>`，避免 git index 和文件冲突。每个克隆
设置自己的 `user.name` / `user.email`：

```sh
git clone http://logistics-agent-orders:<token>@localhost:8420/logistics/logistics-tms.git \
  /var/tmp/GitHub/logistics-tms/agents/logistics-agent-orders
```

中文文档镜像在 `/var/tmp/GitHub/logistics-tms/docs-zh`。

## 分支、提交、PR

- 分支：`feat/<module>/<issue>-<slug>`、`fix/<module>/<issue>-<slug>`、`chore/<module>/<slug>`
- 提交信息必须是 ASCII 的 conventional commit，并引用 issue（`Refs #12`）
- PR 标题也用 ASCII（squash 后会成为提交标题）
- PR 描述用中文：关联 issue、变更范围、契约影响、测试证据、风险
- 推送前先 rebase `origin/main`
- 一个 PR 只做一件事；跨模块重构不允许夹带

## 边界

机器强制：

- `.opencode/agents/<agent>.md` 用 `edit` 权限把智能体限制在自己的目录；但**允许读全仓库**，以便发现别模块的 bug
- `scripts/check-boundaries.mjs --actor=<login>` 检查改动路径是否属于该作者，并禁止一个 PR 横跨多个模块
- CI 会跑这两个检查，`main` 有分支保护

协作约定：

- 若 B 模块卡住 A：A **不许**顺手改 B，而是给 B 开 issue（`mod/b` + `type/bug`/`type/feature`），写清复现和期望，
  并在自己的 issue 里写 `blocked by #N`，同时告知架构师
- 若根因是耦合（"不改 B 的内部实现就没法做 A"），架构师会开 `type/decoupling` issue 给双方，说明缺失的契约

## 审阅

架构师用固定驳回码审阅：

| 代码 | 含义 |
| --- | --- |
| `R1 out-of-scope` | 改了不属于自己的模块（契约变更需事先批准） |
| `R2 coupling` | 直接读别的模块的表/实现，而不是走端口或事件 |
| `R3 contract` | 破坏性修改 `contracts/` 且未走契约流程 |
| `R4 quality` | 缺测试、`npm run check` 红、无迁移、错误处理缺失、泄露密钥 |

审阅压力大时，架构师可以并行启动只读子智能体 `reviewer-boundary` 与 `reviewer-quality`；它们只给意见、不改文件，
合并决定仍由架构师做出。

## 完成标准（DoD）

1. 改动路径在本模块内（`contracts/` 需架构师事先批准）
2. 契约改动向后兼容，或走版本化流程
3. 新行为有单元测试，新 HTTP/数据库路径有集成测试
4. `npm run check` 全绿：类型、边界、三语、测试
5. 有迁移脚本，只动本模块 schema
6. 模块文档（英文）已更新
7. 没有未挂 issue 的 TODO、没有密钥、没有手改生成物

## 合并

- 只做 squash，由架构师通过 Forgejo API 执行
- `main` 禁止直接推送，要求 CI 通过、至少一次批准、合并白名单只含架构师
- 合并后作者需 rebase 同步自己的克隆

## 自动化

架构师会话里有一条 dispatcher automation：

- 触发：`every 60s` 的 shell 动作，空闲时不消耗模型 token
- 在 DeepSeek 双倍价格时段（东八区周一至周五 09:00-12:00、14:00-18:00）直接短路退出
- 轮询 Forgejo 的新 PR、审阅请求、指派给智能体的 issue、未分诊的 issue，然后向对应 OpenCode 会话投递 prompt
  （`delivery: queue`，消息 id 幂等）
- 高峰判断写在 `scripts/dispatch.sh`，不需要反复改 automation 的 cron

## 文档镜像

英文文档随仓库提交。架构师维护 `docs/zh-CN/**`，用 `npm run docs:mirror` 发布到
`/var/tmp/GitHub/logistics-tms/docs-zh`，索引里会标出尚未翻译的文档。
