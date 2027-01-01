import cors from "cors";
import express from "express";
import helmet from "helmet";
import { openapi } from "./openapi.js";
import { bankRouter } from "./bank.js";
import { exceptionRouter } from "./exceptions.js";
import { reportRouter } from "./reports.js";
import { ledgerRouter } from "./ledger.js";
import { reconciliationRouter } from "./reconciliation.js";
import { authRouter, organizationRouter } from "./auth.js";
import { logApiError, requestLogger } from "./logger.js";

export function createApp() {
  const app = express();
  const webOrigin = process.env.WEB_ORIGIN ?? "http://localhost:5173";

  app.disable("x-powered-by");
  app.use(helmet());
  app.use(requestLogger());
  app.use(cors({ origin: webOrigin, credentials: true }));
  app.use(express.json({ limit: "1mb" }));

  // SameSite cookies are the primary CSRF defense; reject cross-origin
  // browser mutations as an additional origin check.
  app.use((request, response, next) => {
    if (["POST", "PUT", "PATCH", "DELETE"].includes(request.method)) {
      const origin = request.get("origin");
      if (origin && origin !== webOrigin) {
        response.status(403).json({ error: "Cross-origin request rejected" });
        return;
      }
    }
    next();
  });

  app.get("/api/v1/openapi.json", (_request, response) => response.json(openapi));
  app.get("/api/v1/docs", (_request, response) => {
    response.type("html").send(`<!doctype html><html><head><title>ReconcileOS API</title></head><body><h1>ReconcileOS API</h1><p>OpenAPI 3.1 contract:</p><a href="./openapi.json">View JSON specification</a><p>Use Swagger Editor or another OpenAPI viewer to inspect the contract. No external scripts are loaded.</p></body></html>`);
  });

  app.get("/api/v1/health", (_request, response) => {
    response.status(200).json({
      status: "ok",
      service: "reconcileos-api",
      timestamp: new Date().toISOString(),
    });
  });

  app.use("/api/v1/auth", authRouter);
  app.use("/api/v1/organizations", organizationRouter);
  app.use("/api/v1/organizations", ledgerRouter);
  app.use("/api/v1/organizations", bankRouter);
  app.use("/api/v1/organizations", reconciliationRouter);
  app.use("/api/v1/organizations", exceptionRouter);
  app.use("/api/v1/organizations", reportRouter);

  app.use((error: unknown, _request: express.Request, response: express.Response, _next: express.NextFunction) => {
    process.stderr.write(`API request failed: ${error instanceof Error ? error.name : "UnknownError"}\n`);
    if (typeof error === "object" && error !== null && "status" in error && (error.status === 400 || error.status === 413)) {
      response.status(error.status).json({error:error.status===413?"Request body too large":"Invalid request body"});
      return;
    }
    response.status(500).json({ error: "An unexpected server error occurred" });
  });

  return app;
}
