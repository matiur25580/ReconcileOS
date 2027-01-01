import { randomUUID } from "node:crypto";
import type { ErrorRequestHandler, RequestHandler } from "express";
import { performance } from "node:perf_hooks";

type LogWriter = (line: string) => void;

const stdoutWriter: LogWriter = (line) => {
  process.stdout.write(line + "\n");
};
const stderrWriter: LogWriter = (line) => {
  process.stderr.write(line + "\n");
};

/**
 * Emits one allow-listed JSON record per HTTP request.
 * Deliberately excludes query strings, headers, cookies, bodies, IPs and user data.
 */
export function requestLogger(write: LogWriter = stdoutWriter): RequestHandler {
  return (request, response, next) => {
    const requestId = randomUUID();
    const startedAt = performance.now();
    response.locals.requestId = requestId;
    response.setHeader("X-Request-Id", requestId);

    response.once("finish", () => {
      write(JSON.stringify({
        timestamp: new Date().toISOString(),
        level: "info",
        event: "http.request",
        requestId,
        method: request.method,
        path: request.path,
        statusCode: response.statusCode,
        durationMs: Math.max(0, Math.round(performance.now() - startedAt)),
      }));
    });
    next();
  };
}

/** Log only the error class and correlation ID; never serialize the error itself. */
export function logApiError(
  error: unknown,
  requestId: string | undefined,
  write: LogWriter = stderrWriter,
): void {
  write(JSON.stringify({
    timestamp: new Date().toISOString(),
    level: "error",
    event: "http.unhandled_error",
    requestId: requestId ?? null,
    errorName: error instanceof Error ? error.name : "UnknownError",
  }));
}
