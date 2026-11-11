import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Db } from "@logistics/contracts";

const DURATION_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];

export interface HttpMetricLabels {
  method: string;
  route: string;
}

export interface DurationMetric extends HttpMetricLabels {
  buckets: number[];
  sumSeconds: number;
  count: number;
}

function escapeLabel(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/"/g, '\\"');
}

function formatNumber(value: number): string {
  return Number.isFinite(value) ? String(value) : "0";
}

export class MetricsRegistry {
  private readonly requests = new Map<string, { labels: HttpMetricLabels; status: string; count: number }>();
  private readonly durations = new Map<string, DurationMetric>();

  record(method: string, route: string, status: number, durationMs: number): void {
    const statusLabel = String(status);
    const requestKey = `${method}\u0000${route}\u0000${statusLabel}`;
    const request = this.requests.get(requestKey);
    if (request) request.count += 1;
    else this.requests.set(requestKey, { labels: { method, route }, status: statusLabel, count: 1 });

    const durationKey = `${method}\u0000${route}`;
    let duration = this.durations.get(durationKey);
    if (!duration) {
      duration = {
        method,
        route,
        buckets: DURATION_BUCKETS.map(() => 0),
        sumSeconds: 0,
        count: 0,
      };
      this.durations.set(durationKey, duration);
    }
    const seconds = Math.max(0, durationMs) / 1000;
    duration.sumSeconds += seconds;
    duration.count += 1;
    for (const [index, bucket] of DURATION_BUCKETS.entries()) {
      if (seconds <= bucket) duration.buckets[index] += 1;
    }
  }

  render(input: { outboxPending: number; uptimeSeconds: number }): string {
    const lines: string[] = [
      "# HELP http_requests_total Total HTTP requests.",
      "# TYPE http_requests_total counter",
    ];
    for (const entry of [...this.requests.values()].sort((a, b) =>
      `${a.labels.method}|${a.labels.route}|${a.status}`.localeCompare(
        `${b.labels.method}|${b.labels.route}|${b.status}`,
      ),
    )) {
      lines.push(
        `http_requests_total{method="${escapeLabel(entry.labels.method)}",route="${escapeLabel(
          entry.labels.route,
        )}",status="${escapeLabel(entry.status)}"} ${entry.count}`,
      );
    }

    lines.push(
      "# HELP http_request_duration_seconds HTTP request duration.",
      "# TYPE http_request_duration_seconds histogram",
    );
    for (const entry of [...this.durations.values()].sort((a, b) =>
      `${a.method}|${a.route}`.localeCompare(`${b.method}|${b.route}`),
    )) {
      const labels = `method="${escapeLabel(entry.method)}",route="${escapeLabel(entry.route)}"`;
      for (const [index, bucket] of DURATION_BUCKETS.entries()) {
        lines.push(
          `http_request_duration_seconds_bucket{${labels},le="${bucket}"} ${entry.buckets[index]}`,
        );
      }
      lines.push(`http_request_duration_seconds_bucket{${labels},le="+Inf"} ${entry.count}`);
      lines.push(`http_request_duration_seconds_sum{${labels}} ${formatNumber(entry.sumSeconds)}`);
      lines.push(`http_request_duration_seconds_count{${labels}} ${entry.count}`);
    }

    lines.push(
      "# HELP outbox_pending Outbox events waiting to be processed.",
      "# TYPE outbox_pending gauge",
      `outbox_pending ${formatNumber(input.outboxPending)}`,
      "# HELP process_uptime_seconds Process uptime in seconds.",
      "# TYPE process_uptime_seconds gauge",
      `process_uptime_seconds ${formatNumber(input.uptimeSeconds)}`,
    );
    return `${lines.join("\n")}\n`;
  }
}

export interface MetricsOptions {
  uptimeSeconds?: () => number;
}

function routePattern(request: FastifyRequest): string {
  return request.routeOptions?.url ?? "unmatched";
}

export function registerMetrics(
  app: FastifyInstance,
  db: Db,
  options: MetricsOptions = {},
): MetricsRegistry {
  const registry = new MetricsRegistry();
  const uptime = options.uptimeSeconds ?? (() => process.uptime());

  app.addHook("onResponse", async (request: FastifyRequest, reply: FastifyReply) => {
    registry.record(request.method, routePattern(request), reply.statusCode, reply.elapsedTime);
  });

  app.get("/metrics", async (_request, reply) => {
    const { rows } = await db.query<{ count: number | string }>(
      `select count(*)::int as count
         from platform.outbox
        where processed_at is null`,
    );
    reply.header("content-type", "text/plain; version=0.0.4; charset=utf-8");
    return reply.send(
      registry.render({
        outboxPending: Number(rows[0]?.["count"] ?? 0),
        uptimeSeconds: uptime(),
      }),
    );
  });

  return registry;
}
