import { describe, expect, it } from "vitest";
import { MetricsRegistry } from "./metrics.ts";

describe("MetricsRegistry", () => {
  it("renders request counters and duration histograms", () => {
    const registry = new MetricsRegistry();
    registry.record("GET", "/api/v1/items/:id", 200, 5);
    registry.record("GET", "/api/v1/items/:id", 200, 300);
    registry.record("GET", "/api/v1/items/:id", 500, 12_000);

    const text = registry.render({ outboxPending: 3, uptimeSeconds: 12.5 });
    expect(text).toContain(
      'http_requests_total{method="GET",route="/api/v1/items/:id",status="200"} 2',
    );
    expect(text).toContain(
      'http_requests_total{method="GET",route="/api/v1/items/:id",status="500"} 1',
    );
    expect(text).toContain(
      'http_request_duration_seconds_bucket{method="GET",route="/api/v1/items/:id",le="0.005"} 1',
    );
    expect(text).toContain(
      'http_request_duration_seconds_bucket{method="GET",route="/api/v1/items/:id",le="0.5"} 2',
    );
    expect(text).toContain(
      'http_request_duration_seconds_bucket{method="GET",route="/api/v1/items/:id",le="+Inf"} 3',
    );
    expect(text).toContain(
      'http_request_duration_seconds_sum{method="GET",route="/api/v1/items/:id"} 12.305',
    );
    expect(text).toContain(
      'http_request_duration_seconds_count{method="GET",route="/api/v1/items/:id"} 3',
    );
    expect(text).toContain("outbox_pending 3");
    expect(text).toContain("process_uptime_seconds 12.5");
  });

  it("escapes Prometheus label values", () => {
    const registry = new MetricsRegistry();
    registry.record("GET", '/route"with\\quotes\n', 200, 1);
    const text = registry.render({ outboxPending: 0, uptimeSeconds: 0 });
    expect(text).toContain('route="/route\\"with\\\\quotes\\n"');
  });
});
