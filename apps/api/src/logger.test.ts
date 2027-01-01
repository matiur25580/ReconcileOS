import { EventEmitter } from "node:events";
import type { Request, Response } from "express";
import { describe, expect, it, vi } from "vitest";
import { logApiError, requestLogger } from "./logger.js";

describe("structured request logging", () => {
  it("writes an allow-listed request record without query strings or secrets", () => {
    const writes: string[] = [];
    const response = new EventEmitter() as EventEmitter & {
      locals: Record<string, unknown>;
      statusCode: number;
      setHeader: (name: string, value: string) => void;
    };
    response.locals = {};
    response.statusCode = 200;
    const headers: Record<string, string> = {};
    response.setHeader = (name, value) => { headers[name] = value; };
    const request = {
      method: "GET",
      path: "/api/v1/organizations/org-id/ledger-transactions",
      originalUrl: "/api/v1/organizations/org-id/ledger-transactions?token=do-not-log",
      headers: { cookie: "session=do-not-log", authorization: "Bearer do-not-log" },
      body: { password: "do-not-log" },
    } as unknown as Request;
    const next = vi.fn();

    requestLogger(line => writes.push(line))(request, response as unknown as Response, next);
    expect(next).toHaveBeenCalledOnce();
    expect(headers["X-Request-Id"]).toBe(response.locals.requestId);
    response.emit("finish");

    expect(writes).toHaveLength(1);
    const record = JSON.parse(writes[0]!) as Record<string, unknown>;
    expect(record).toMatchObject({
      level: "info",
      event: "http.request",
      method: "GET",
      path: "/api/v1/organizations/org-id/ledger-transactions",
      statusCode: 200,
    });
    expect(record.requestId).toBeTypeOf("string");
    expect(record.durationMs).toBeTypeOf("number");
    expect(writes[0]).not.toContain("do-not-log");
    expect(writes[0]).not.toContain("token=");
    expect(writes[0]).not.toContain("authorization");
  });

  it("logs only error class and request correlation ID", () => {
    const writes: string[] = [];
    logApiError(new Error("sensitive database detail"), "request-123", line => writes.push(line));
    expect(writes).toHaveLength(1);
    expect(JSON.parse(writes[0]!)).toMatchObject({
      level: "error",
      event: "http.unhandled_error",
      requestId: "request-123",
      errorName: "Error",
    });
    expect(writes[0]).not.toContain("sensitive database detail");
  });
});
