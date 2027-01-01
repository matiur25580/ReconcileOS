import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import { createApp } from "./app.js";

describe("health endpoint", () => {
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    server = createServer(createApp());
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Test server did not bind");
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  });

  it("serves the API contract and rejects malformed JSON without leaking internals",async()=>{
    const spec=await fetch(`${baseUrl}/api/v1/openapi.json`);
    expect(spec.status).toBe(200);expect(await spec.json()).toMatchObject({openapi:"3.1.0"});
    const docs=await fetch(`${baseUrl}/api/v1/docs`);expect(docs.status).toBe(200);
    const bad=await fetch(`${baseUrl}/api/v1/auth/login`,{method:"POST",headers:{"content-type":"application/json"},body:"{"});
    expect(bad.status).toBe(400);expect(await bad.json()).toEqual({error:"Invalid request body"});
    expect(bad.headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/i);
    const large=await fetch(`${baseUrl}/api/v1/auth/login`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({padding:"x".repeat(1_100_000)})});
    expect(large.status).toBe(413);
  });
  it("returns service health without exposing infrastructure details", async () => {
    const response = await fetch(`${baseUrl}/api/v1/health`);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/i);
    expect(body).toMatchObject({ status: "ok", service: "reconcileos-api" });
    expect(typeof body.timestamp).toBe("string");
    expect(response.headers.get("x-powered-by")).toBeNull();
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  });
});
