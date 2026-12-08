# ADR 0003：用事务性 outbox 替代消息中间件

状态：已接受，2026-12-09

## 背景

需要异步协作，但在单机上引入 Kafka/RabbitMQ/Redis 只会增加运维面。

## 决定

事件与状态变更在同一事务写入 `platform.outbox`。`apps/worker` 用 `for update skip locked` 拉取，调用 handler，
记录 `processed_at`、`attempts`、`next_attempt_at`、`last_error`。

- handler 必须幂等
- 指数退避，最多 10 次，之后置为死信（保留 `last_error`）
- 轮询间隔 1 秒，对本业务足够

## 影响

- 无需额外基础设施，进程崩溃也不会丢事件。
- 顺序只保证在单个生产者事务内。
- 未来吞吐上来时，可以在不改生产者的前提下用中继把 outbox 投递到消息队列。
