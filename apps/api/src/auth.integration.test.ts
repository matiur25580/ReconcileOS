import { createServer, type Server } from "node:http";
import { createPrismaClient } from "./db.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { withOrganizationContext } from "./tenant-context.js";

const databaseUrl = process.env.DATABASE_URL;
const prisma = createPrismaClient();

describe.skipIf(!databaseUrl)("authentication, organization membership and RBAC", () => {
  let server: Server;
  let baseUrl: string;
  let organizationId = "";
  let userId = "";
  let cookie = "";

  beforeAll(async () => {
    await prisma.$connect();
    server = createServer(createApp());
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Test server did not bind");
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    if (organizationId) {
      await withOrganizationContext(prisma, organizationId, (transaction) =>
        transaction.organization.deleteMany({ where: { id: organizationId } }),
      );
    }
    if (userId) {
      await prisma.user.deleteMany({ where: { id: userId } });
    }
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
    await prisma.$disconnect();
  });

  it("registers an owner, authenticates sessions, enforces membership and applies role permissions", async () => {
    const testEmail = `auth-${Date.now()}@example.test`;
    const testPassword = "Correct-Horse-Battery-42!";
    const registration = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: testEmail,
        displayName: "Reconcile Test Owner",
        password: testPassword,
        organizationName: "Test Finance Organization",
      }),
    });

    expect(registration.status).toBe(201);
    const registrationBody = await registration.json() as {
      user: { id: string; email: string };
      organization: { id: string };
      role: string;
    };
    userId = registrationBody.user.id;
    organizationId = registrationBody.organization.id;
    expect(registrationBody.role).toBe("OWNER");

    const setCookie = registration.headers.get("set-cookie");
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Lax");
    cookie = setCookie!.split(";")[0]!;

    const me = await fetch(`${baseUrl}/api/v1/auth/me`, { headers: { cookie } });
    expect(me.status).toBe(200);
    expect(await me.json()).toEqual({
      user: { id: userId, email: testEmail, displayName: "Reconcile Test Owner" },
    });

    const contextUrl = `${baseUrl}/api/v1/organizations/${organizationId}/context`;
    const context = await fetch(contextUrl, { headers: { cookie } });
    expect(context.status).toBe(200);
    expect(await context.json()).toMatchObject({
      organizationId,
      role: "OWNER",
    });

    const membersUrl = `${baseUrl}/api/v1/organizations/${organizationId}/members`;
    const membersAsOwner = await fetch(membersUrl, { headers: { cookie } });
    expect(membersAsOwner.status).toBe(200);
    expect(await membersAsOwner.json()).toMatchObject({
      members: [{ role: "OWNER", user: { id: userId } }],
    });

    const outsider = await fetch(
      `${baseUrl}/api/v1/organizations/00000000-0000-4000-8000-000000000000/context`,
      { headers: { cookie } },
    );
    expect(outsider.status).toBe(403);

    await withOrganizationContext(prisma, organizationId, (transaction) =>
      transaction.membership.update({
        where: { organizationId_userId: { organizationId, userId } },
        data: { role: "AUDITOR" },
      }),
    );

    const auditorMembers = await fetch(membersUrl, { headers: { cookie } });
    expect(auditorMembers.status).toBe(403);

    const auditorContext = await fetch(contextUrl, { headers: { cookie } });
    expect(auditorContext.status).toBe(200);
    expect(await auditorContext.json()).toMatchObject({
      role: "AUDITOR",
      permissions: ["finance:read", "audit:read"],
    });

    const logout = await fetch(`${baseUrl}/api/v1/auth/logout`, {
      method: "POST",
      headers: { cookie },
    });
    expect(logout.status).toBe(204);

    const afterLogout = await fetch(`${baseUrl}/api/v1/auth/me`, { headers: { cookie } });
    expect(afterLogout.status).toBe(401);

    const invalidLogin = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: testEmail, password: "Wrong-password-value" }),
    });
    expect(invalidLogin.status).toBe(401);

    const unknownUserLogin = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: `missing-${Date.now()}@example.test`, password: testPassword }),
    });
    expect(unknownUserLogin.status).toBe(401);

    const login = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: testEmail, password: testPassword }),
    });
    expect(login.status).toBe(200);
    const loginCookie = login.headers.get("set-cookie");
    expect(loginCookie).toContain("HttpOnly");
    const authenticatedAgain = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { cookie: loginCookie!.split(";")[0]! },
    });
    expect(authenticatedAgain.status).toBe(200);
  });

  it("rejects malformed registration and wrong-origin browser mutations", async () => {
    const invalid = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "not-an-email", password: "short" }),
    });
    expect(invalid.status).toBe(400);

    const csrf = await fetch(`${baseUrl}/api/v1/auth/logout`, {
      method: "POST",
      headers: { origin: "https://attacker.invalid" },
    });
    expect(csrf.status).toBe(403);
  });
});
