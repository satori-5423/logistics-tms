import { describe, expect, it } from "vitest";
import type { Db } from "@logistics/contracts";
import { registerMetrics } from "./metrics.ts";
import { createTestApp } from "./test-support.ts";

describe("metrics endpoint", () => {
  it("records route patterns and renders Prometheus text without high-cardinality ids", async () => {
    const db = {
      query: async () => ({ rows: [{ count: "3" }], rowCount: 1 }),
    } as unknown as Db;
    const app = createTestApp();
    registerMetrics(app, db, { uptimeSeconds: () => 12.5 });

    app.get("/api/v1/items/:id", async (_request, reply) => {
      reply.code(201);
      return { ok: true };
    });
    app.get("/api/v1/explode", async (_request, reply) => {
      reply.code(500);
      return { error: "boom" };
    });

    await app.ready();
    try {
      expect((await app.inject({ method: "GET", url: "/api/v1/items/abc" })).statusCode).toBe(201);
      expect((await app.inject({ method: "GET", url: "/api/v1/items/def" })).statusCode).toBe(201);
      expect((await app.inject({ method: "GET", url: "/api/v1/explode" })).statusCode).toBe(500);
      const missing = await app.inject({ method: "GET", url: "/nope" });
      expect(missing.statusCode).toBe(404);

      const response = await app.inject({ method: "GET", url: "/metrics" });
      expect(response.statusCode).toBe(200);
      expect(response.headers["content-type"]).toContain("text/plain");
      expect(response.body).toContain(
        'http_requests_total{method="GET",route="/api/v1/items/:id",status="201"} 2',
      );
      expect(response.body).toContain(
        'http_requests_total{method="GET",route="/api/v1/explode",status="500"} 1',
      );
      expect(response.body).toContain(
        'http_requests_total{method="GET",route="unmatched",status="404"} 1',
      );
      expect(response.body).toContain(
        'http_request_duration_seconds_count{method="GET",route="/api/v1/items/:id"} 2',
      );
      expect(response.body).toContain("outbox_pending 3");
      expect(response.body).toContain("process_uptime_seconds 12.5");
      expect(response.body).not.toContain("/api/v1/items/abc");
      expect(response.body).not.toContain("/api/v1/items/def");
    } finally {
      await app.close();
    }
  });
});
