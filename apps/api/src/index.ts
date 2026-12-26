import { registerGoals } from "./http/routes/goals";
import { registerCommunicationRoutes } from "./http/routes/communication";
import { registerIntelligenceRoutes } from "./http/routes/intelligence";
import { registerMcpRoutes } from "./http/routes/mcp";
import { registerGovernance } from "./http/routes/governance";
/**
 * Verakis API entrypoint.
 * Boots Fastify with CORS, Swagger/OpenAPI, structured error handling,
 * the auth pre-handler, and all v1 route groups. Graceful shutdown on
 * SIGINT/SIGTERM stops the scheduler and drains the Postgres pool.
 */
import Fastify from "fastify";
import cors from "@fastify/cors";
import { ZodError } from "zod";
import { VerakisError } from "@verakis/core";
import { loadConfig } from "./config";
import { checkSharedDatabase, clientOrigin, guardSharedHost, sharedServer } from "./shared";
import { buildContainer } from "./container";
import { runMigrations, defaultMigrationsDir } from "./db/migrate";
import { Pool } from "pg";
import { makeAuthHook } from "./http/auth";
import { registerAuthRoutes } from "./http/routes/auth-routes";
import { registerAccountRoutes } from "./http/routes/accounts";
import { registerOutreachRoutes } from "./http/routes/outreach";
import { registerTaskRoutes } from "./http/routes/tasks";
import { registerAgentRoutes } from "./http/routes/agents";
import { registerBriefingRoutes } from "./http/routes/briefing";
import { registerReportRoutes } from "./http/routes/reports";
import { registerIntegrationRoutes } from "./http/routes/integrations";
import { registerAuditRoutes } from "./http/routes/audit-routes";
import { registerSettingsRoutes } from "./http/routes/settings";
import { registerGoogleOAuthRoutes } from "./http/routes/google-oauth";
import { registerDashboardRoutes } from "./http/routes/dashboard";
import { registerScheduleRoutes } from "./http/routes/schedule";
import { registerOutreachDeliveryRoutes } from "./http/routes/outreach-delivery";
import { registerAuditAiRoutes } from "./http/routes/audit-ai";
import { registerPrefsRoutes } from "./http/routes/prefs";
import { registerBulkRoutes } from "./http/routes/bulk";
import { registerChurnDefinitionRoutes } from "./http/routes/churn-defs";
import { registerProposalRoutes } from "./http/routes/proposals";
import { registerApprovalPolicyRoutes } from "./http/routes/approval-policies";
import { registerConnectorHealthRoutes } from "./http/routes/connector-health";
import { registerVerakionRoutes } from "./http/routes/verakion";
import { registerVerakionStreamRoutes } from "./http/routes/verakion-stream";
import { registerLlmHealthRoutes } from "./http/routes/llm-health";

export async function main(desktopReady?: (stop:()=>Promise<void>)=>void): Promise<void> {
  const config = loadConfig();
  const shared = desktopReady ? undefined : sharedServer(config);
  if (!desktopReady) {
    const migrationPool = new Pool({ connectionString: config.DATABASE_URL });
    try {
      // Provision new workspaces with the migration CLI. Never mutate a different
      // organization's database before checking the deployment's identity.
      if(config.NODE_ENV==="production" || config.WORKSPACE_ID) {
        if(!config.WORKSPACE_ID) throw new Error("WORKSPACE_ID is required in production.");
        const identity=await migrationPool.query("SELECT id FROM workspace_identity");
        if(identity.rows[0]?.id!==config.WORKSPACE_ID)
          throw new Error("Configured workspace does not match this database.");
      }
      if (shared) await checkSharedDatabase(migrationPool);
      else {
        const ran = await runMigrations(migrationPool, defaultMigrationsDir());
        console.log(ran.length ? `Applied migrations: ${ran.join(", ")}` : "Database up to date");
      }
    } finally {
      await migrationPool.end();
    }
  }
  const container = await buildContainer(config);

  const app = Fastify({
    ...(shared && { https:shared.https, requestTimeout:60000, connectionTimeout:120000 }),
    logger: { level: config.NODE_ENV === "production" ? "info" : "debug",
      serializers:{req:(r)=>({method:r.method,path:r.url?.split("?")[0]})},
      redact:["req.headers.authorization","password","accessToken","refreshToken"],
    },
    bodyLimit: 25 * 1024 * 1024, // CSV uploads
  });

  if (shared) guardSharedHost(app,shared.host,container.workspaceId,container.pool);
  await app.register(cors, { methods:["GET","HEAD","POST","PUT","PATCH","DELETE"], origin: desktopReady || shared ? [clientOrigin] : [new URL(config.WEB_BASE_URL).origin, clientOrigin,
    ...(config.NODE_ENV === "production" ? [] : ["http://127.0.0.1:3100", "http://localhost:3100"])] });
  if (!desktopReady && !shared) {
  const swagger = (await import("@fastify/swagger")).default;
  const swaggerUi = (await import("@fastify/swagger-ui")).default;
  await app.register(swagger, {
    openapi: {
      info: { title: "Verakis API", version: "1.0.0", description: "Customer Success Intelligence Platform" },
      servers: [{ url: `http://localhost:${config.API_PORT}` }],
      components: {
        securitySchemes: {
          bearer: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
          apiKey: { type: "apiKey", in: "header", name: "x-api-key" },
        },
      },
      security: [{ bearer: [] }, { apiKey: [] }],
    },
  });
  await app.register(swaggerUi, { routePrefix: "/docs" });
  } else if (desktopReady) {
    app.addHook("onRequest", async (req,reply)=>{
      if (req.headers.host !== "127.0.0.1:"+config.API_PORT ||
          (req.headers.origin && req.headers.origin !== "verakis://workspace")) {
        return reply.code(403).send({error:"Unexpected desktop origin"});
      }
    });
  }

  // Structured error handler: never leak stack traces, always include recovery.
  app.setErrorHandler((err, req, reply) => {
    if (err instanceof VerakisError) {
      reply.code(err.httpStatus).send({ error: err.toJSON() });
      return;
    }
    if (err instanceof ZodError) {
      reply.code(400).send({
        error: {
          code: "VALIDATION_ERROR",
          message: "Request body or query failed validation",
          details: { issues: err.issues },
          recovery: "Correct the highlighted fields and retry.",
          retryable: false,
        },
      });
      return;
    }
    req.log.error({name:err.name,code:err.code}, "Unhandled error");
    reply.code(500).send({
      error: {
        code: "INTERNAL_ERROR",
        message: "An unexpected error occurred.",
        recovery: "Retry the request. If the problem persists, contact your administrator.",
        retryable: true,
      },
    });
  });

  // Public health endpoint (no auth)
  app.get("/health", async () => {
    try {
      await container.pool.query("SELECT 1");
      return { status: "ok", time: new Date().toISOString() };
    } catch {
      return { status: "degraded" };
    }
  });

  // Auth pre-handler for everything under /api/v1 except /auth/login
  const authHook = makeAuthHook(container);
  app.addHook("preHandler", async (req, reply) => {
    const path=req.routeOptions.url;
    if (!path?.startsWith("/api/v1")) return;
    if (path==="/api/v1/auth/login") return;
    // Google OAuth callback is invoked by Google's redirect (no bearer token);
    // identity comes from the signed `state` token.
    if (path==="/api/v1/integrations/google/callback") return;
    await authHook(req, reply);
  });

  registerAuthRoutes(app, container);
  registerGovernance(app, container);
  registerMcpRoutes(app, container);
  registerCommunicationRoutes(app, container);
  registerIntelligenceRoutes(app, container);
  registerGoals(app, container);
  registerBriefingRoutes(app, container);
  registerAccountRoutes(app, container);
  registerOutreachRoutes(app, container);
  registerTaskRoutes(app, container);
  registerAgentRoutes(app, container);
  registerReportRoutes(app, container);
  registerIntegrationRoutes(app, container);
  registerAuditRoutes(app, container);
  registerSettingsRoutes(app, container);
  registerGoogleOAuthRoutes(app, container);
  registerDashboardRoutes(app, container);
  registerScheduleRoutes(app, container);
  registerOutreachDeliveryRoutes(app, container);
  registerAuditAiRoutes(app, container);
  registerPrefsRoutes(app, container);
  registerBulkRoutes(app, container);
  registerChurnDefinitionRoutes(app, container);
  registerProposalRoutes(app, container);
  registerApprovalPolicyRoutes(app, container);
  registerConnectorHealthRoutes(app, container);
  registerVerakionRoutes(app, container);
  registerVerakionStreamRoutes(app, container);
  registerLlmHealthRoutes(app, container);

  const shutdown = async (signal: string): Promise<void> => {
    app.log.info({ signal }, "Shutting down");
    container.scheduler.stop();
    await app.close();
    await container.pool.end();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  await app.listen({ port: config.API_PORT, host: config.API_HOST });
  desktopReady?.(()=>shutdown("desktop"));
  app.log.info(`Verakis API listening on ${config.API_HOST}:${config.API_PORT}`);
  if (!desktopReady && !shared) app.log.info(`API docs: http://localhost:${config.API_PORT}/docs`);
}

if (require.main === module) main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
