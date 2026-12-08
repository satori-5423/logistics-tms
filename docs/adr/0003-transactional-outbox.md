# ADR 0003: Transactional outbox instead of a message broker

Status: accepted, 2026-12-09

## Context

Async collaboration is required, but adding Kafka/RabbitMQ/Redis to a local single-machine setup increases operational
surface for little gain.

## Decision

Events are inserted into `platform.outbox` in the same transaction as the state change. `apps/worker` polls due rows with
`for update skip locked`, invokes handlers, and stores `processed_at`, `attempts`, `next_attempt_at` and `last_error`.

- Handlers must be idempotent.
- Retries use exponential backoff, capped at 10 attempts, after which the row is dead-lettered (`processed_at` set with
  `last_error` retained).
- Polling interval is one second; latency is acceptable for this domain.

## Consequences

- No extra infrastructure, no lost events on crash.
- Ordering is per producer transaction, not global.
- If throughput grows, the same outbox contract can be drained by a broker relay without changing producers.
