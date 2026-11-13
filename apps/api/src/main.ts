import Fastify from "fastify";
import cors from "@fastify/cors";
import pg from "pg";
import type { ApiErrorBody } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { bootstrap, createPlatformService, loadConfigFromEnv } from "@logistics/module-platform";

const { Pool } = pg;

async function main(): Promise<void> {
  const config = loadConfigFromEnv();
  const pool = new Pool({ connectionString: config.databaseUrl, max: 20 });
  const platform = createPlatformService(pool, config);

  const app = Fastify({
    logger: { level: process.env["LOG_LEVEL"] ?? "info" },
  });

  await app.register(cors, {
    origin: config.corsOrigins,
    credentials: true,
    methods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
  });

  app.decorateRequest("principal", null);

  app.addHook("onRequest", async (request) => {
    const header = request.headers.authorization;
    if (!header || !header.startsWith("Bearer ")) return;
    request.principal = await platform.authenticate(header.slice("Bearer ".length));
  });

  app.setErrorHandler((rawError, request, reply) => {
    const error = rawError as Error & { statusCode?: number };
    if (error instanceof AppError) {
      const body: ApiErrorBody = {
        error: { code: error.code, message: error.message, details: error.details },
      };
      reply.status(error.status).send(body);
      return;
    }
    const status = error.statusCode ?? 500;
    if (status < 500) {
      reply.status(status).send({
        error: { code: "VALIDATION_FAILED", message: error.message },
      } satisfies ApiErrorBody);
      return;
    }
    request.log.error({ err: error }, "unhandled request error");
    reply.status(500).send({
      error: { code: "INTERNAL", message: "internal server error" },
    } satisfies ApiErrorBody);
  });

  app.get("/health", async () => {
    const { rows } = await pool.query<{ now: Date }>("select now()");
    return { status: "ok", time: rows[0]?.now?.toISOString() ?? null };
  });

  const { modules, ctx } = await bootstrap(pool, config);
  for (const module of modules) {
    await module.registerRoutes(app, ctx);
    app.log.info({ module: module.name }, "module routes registered");
  }

  await app.listen({ port: config.apiPort, host: process.env["API_HOST"] ?? "127.0.0.1" });
  app.log.info({ port: config.apiPort, modules: modules.map((m) => m.name) }, "api listening");

  const shutdown = async (signal: string): Promise<void> => {
    app.log.info({ signal }, "shutting down");
    await app.close();
    await pool.end();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
