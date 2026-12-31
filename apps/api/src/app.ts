import cors from "cors";
import express from "express";
import helmet from "helmet";
import { bankRouter } from "./bank.js";
import { exceptionRouter } from "./exceptions.js";
import { reportRouter } from "./reports.js";
import { ledgerRouter } from "./ledger.js";
import { reconciliationRouter } from "./reconciliation.js";
import { authRouter, organizationRouter } from "./auth.js";

export function createApp() {
  const app = express();
  const webOrigin = process.env.WEB_ORIGIN ?? "http://localhost:5173";

  app.disable("x-powered-by");
  app.use(helmet());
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
    response.status(500).json({ error: "An unexpected server error occurred" });
  });

  return app;
}
