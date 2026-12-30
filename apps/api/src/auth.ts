import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { Router, type Request, type Response, type NextFunction } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { prisma } from "./db.js";
import { withOrganizationContext } from "./tenant-context.js";

const SESSION_COOKIE = process.env.SESSION_COOKIE_NAME ?? "reconcileos.sid";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const PASSWORD_COST = 32768;
const PASSWORD_BLOCK_SIZE = 8;
const PASSWORD_PARALLELIZATION = 1;
const PASSWORD_KEY_LENGTH = 64;
const DUMMY_PASSWORD_HASH = `scrypt$${PASSWORD_COST}$${PASSWORD_BLOCK_SIZE}$${PASSWORD_PARALLELIZATION}$00112233445566778899aabbccddeeff$${"00".repeat(PASSWORD_KEY_LENGTH)}`;

async function derivePasswordKey(
  password: string,
  salt: Buffer,
  cost = PASSWORD_COST,
  blockSize = PASSWORD_BLOCK_SIZE,
  parallelization = PASSWORD_PARALLELIZATION,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(
      password,
      salt,
      PASSWORD_KEY_LENGTH,
      { N: cost, r: blockSize, p: parallelization, maxmem: 64 * 1024 * 1024 },
      (error, derivedKey) => {
        if (error) reject(error);
        else resolve(derivedKey as Buffer);
      },
    );
  });
}

async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derivePasswordKey(password, salt);
  return [
    "scrypt",
    PASSWORD_COST,
    PASSWORD_BLOCK_SIZE,
    PASSWORD_PARALLELIZATION,
    salt.toString("hex"),
    key.toString("hex"),
  ].join("$");
}

async function verifyPassword(password: string, encoded: string | null): Promise<boolean> {
  if (!encoded) return false;
  const [algorithm, cost, blockSize, parallelization, saltHex, keyHex] = encoded.split("$");
  if (algorithm !== "scrypt" || !cost || !blockSize || !parallelization || !saltHex || !keyHex) {
    return false;
  }
  const salt = Buffer.from(saltHex, "hex");
  const expected = Buffer.from(keyHex, "hex");
  if (salt.length !== 16 || expected.length !== PASSWORD_KEY_LENGTH) return false;

  const actual = await derivePasswordKey(
    password,
    salt,
    Number(cost),
    Number(blockSize),
    Number(parallelization),
  );
  return timingSafeEqual(actual, expected);
}
function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

async function derivePasswordKey(password: string, salt: Buffer): Promise<Buffer> {
  return (await scryptAsync(password, salt, PASSWORD_KEY_LENGTH, {
    N: PASSWORD_COST,
    r: PASSWORD_BLOCK_SIZE,
    p: PASSWORD_PARALLELIZATION,
    maxmem: 64 * 1024 * 1024,
  })) as Buffer;
}

async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derivePasswordKey(password, salt);
  return [
    "scrypt",
    PASSWORD_COST,
    PASSWORD_BLOCK_SIZE,
    PASSWORD_PARALLELIZATION,
    salt.toString("hex"),
    key.toString("hex"),
  ].join("$");
}

async function verifyPassword(password: string, encoded: string | null): Promise<boolean> {
  if (!encoded) return false;
  const [algorithm, cost, blockSize, parallelization, saltHex, keyHex] = encoded.split("$");
  if (algorithm !== "scrypt" || !cost || !blockSize || !parallelization || !saltHex || !keyHex) {
    return false;
  }
  const salt = Buffer.from(saltHex, "hex");
  const expected = Buffer.from(keyHex, "hex");
  if (salt.length !== 16 || expected.length !== PASSWORD_KEY_LENGTH) return false;

  const actual = await scryptAsync(password, salt, expected.length, {
    N: Number(cost),
    r: Number(blockSize),
    p: Number(parallelization),
    maxmem: 64 * 1024 * 1024,
  }) as Buffer;
  return timingSafeEqual(actual, expected);
}

function createSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

function readCookie(request: Request, name: string): string | undefined {
  const header = request.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0) continue;
    if (part.slice(0, separator).trim() === name) {
      try {
        return decodeURIComponent(part.slice(separator + 1).trim());
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

function setSessionCookie(response: Response, token: string): void {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  response.setHeader(
    "Set-Cookie",
    `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_MS / 1000}${secure}`,
  );
}

function clearSessionCookie(response: Response): void {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  response.setHeader(
    "Set-Cookie",
    `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`,
  );
}

function publicUser(user: { id: string; email: string; displayName: string }) {
  return { id: user.id, email: user.email, displayName: user.displayName };
}

function organizationSlug(name: string): string {
  const base = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0,  sixtyChars);
  return `${base || "organization"}-${randomBytes(4).toString("hex")}`;
}
const sixtyChars = 60;

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Too many authentication attempts. Try again later." },
});

export const authRouter = Router();

authRouter.post("/register", authLimiter, async (request, response) => {
  const parsed = registerSchema.safeParse(request.body);
  if (!parsed.success) {
    response.status(400).json({ error: "Invalid registration details", issues: parsed.error.issues });
    return;
  }

  const { email, displayName, password, organizationName } = parsed.data;
  const normalizedEmail = email.toLowerCase();
  const existing = await prisma.user.findUnique({ where: { email: normalizedEmail }, select: { id: true } });
  if (existing) {
    response.status(409).json({ error: "An account with this email already exists" });
    return;
  }

  const passwordHash = await hashPassword(password);
  const token = createSessionToken();
  const organizationId = randomUUID();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

  try {
    const result = await prisma.$transaction(async (transaction) => {
      await transaction.$queryRaw`SELECT set_config('app.current_organization_id', ${organizationId}, true)`;
      const user = await transaction.user.create({
        data: { email: normalizedEmail, displayName, passwordHash },
      });
      const organization = await transaction.organization.create({
        data: { id: organizationId, name: organizationName, slug: organizationSlug(organizationName) },
      });
      const membership = await transaction.membership.create({
        data: { organizationId, userId: user.id, role: "OWNER" },
      });
      const session = await transaction.session.create({
        data: { userId: user.id, tokenHash: hashToken(token), expiresAt },
      });
      return { user, organization, membership, session };
    });

    setSessionCookie(response, token);
    response.status(201).json({
      user: publicUser(result.user),
      organization: { id: result.organization.id, name: result.organization.name, slug: result.organization.slug },
      role: result.membership.role,
    });
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") {
      response.status(409).json({ error: "An account or organization identifier already exists" });
      return;
    }
    throw error;
  }
});

authRouter.post("/login", authLimiter, async (request, response) => {
  const parsed = loginSchema.safeParse(request.body);
  if (!parsed.success) {
    response.status(400).json({ error: "Invalid email or password" });
    return;
  }

  const email = parsed.data.email.toLowerCase();
  const user = await prisma.user.findUnique({ where: { email } });
  const valid = await verifyPassword(parsed.data.password, user?.passwordHash ?? DUMMY_PASSWORD_HASH);
  if (!user || !valid) {
    response.status(401).json({ error: "Invalid email or password" });
    return;
  }

  const token = createSessionToken();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await prisma.session.create({
    data: { userId: user.id, tokenHash: hashToken(token), expiresAt },
  });
  setSessionCookie(response, token);
  response.status(200).json({ user: publicUser(user) });
});

export function requireAuthentication(request: Request, response: Response, next: NextFunction): void {
  const token = readCookie(request, SESSION_COOKIE);
  if (!token || token.length > 128) {
    response.status(401).json({ error: "Authentication required" });
    return;
  }

  void prisma.session.findFirst({
    where: { tokenHash: hashToken(token), expiresAt: { gt: new Date() } },
    select: { id: true, userId: true },
  }).then((session) => {
    if (!session) {
      response.status(401).json({ error: "Authentication required" });
      return;
    }
    response.locals.auth = { userId: session.userId, sessionId: session.id } satisfies AuthContext;
    next();
  }).catch(next);
}

export function requireOrganizationMembership(request: Request, response: Response, next: NextFunction): void {
  const organizationIdParam = request.params.organizationId;
  const organizationId = Array.isArray(organizationIdParam) ? organizationIdParam[0] : organizationIdParam;
  const auth = response.locals.auth as AuthContext | undefined;
  if (!auth || !organizationId || !z.string().uuid().safeParse(organizationId).success) {
    response.status(400).json({ error: "A valid organization context is required" });
    return;
  }

  void withOrganizationContext(prisma, organizationId, (transaction) =>
    transaction.membership.findUnique({
      where: { organizationId_userId: { organizationId, userId: auth.userId } },
      select: { organizationId: true, userId: true, role: true },
    }),
  ).then((membership) => {
    if (!membership) {
      response.status(403).json({ error: "You are not a member of this organization" });
      return;
    }
    response.locals.membership = membership as MembershipContext;
    next();
  }).catch(next);
}

export function requireRoles(...allowedRoles: Role[]) {
  return (_request: Request, response: Response, next: NextFunction): void => {
    const membership = response.locals.membership as MembershipContext | undefined;
    if (!membership) {
      response.status(403).json({ error: "Organization membership required" });
      return;
    }
    if (!allowedRoles.includes(membership.role)) {
      response.status(403).json({ error: "Your organization role cannot perform this action" });
      return;
    }
    next();
  };
}

authRouter.post("/logout", requireAuthentication, async (_request, response) => {
  const auth = response.locals.auth as AuthContext;
  await prisma.session.deleteMany({ where: { id: auth.sessionId } });
  clearSessionCookie(response);
  response.status(204).end();
});

authRouter.get("/me", requireAuthentication, async (_request, response) => {
  const auth = response.locals.auth as AuthContext;
  const user = await prisma.user.findUnique({
    where: { id: auth.userId },
    select: { id: true, email: true, displayName: true },
  });
  if (!user) {
    response.status(401).json({ error: "Authentication required" });
    return;
  }
  response.status(200).json({ user });
});

export const organizationRouter = Router({ mergeParams: true });

organizationRouter.get(
  "/:organizationId/context",
  requireAuthentication,
  requireOrganizationMembership,
  (_request, response) => {
    const membership = response.locals.membership as MembershipContext;
    response.status(200).json({
      organizationId: membership.organizationId,
      role: membership.role,
      permissions: rolePermissions[membership.role],
    });
  },
);

organizationRouter.get(
  "/:organizationId/members",
  requireAuthentication,
  requireOrganizationMembership,
  requireRoles("OWNER", "ADMIN"),
  async (_request, response) => {
    const membership = response.locals.membership as MembershipContext;
    const members = await withOrganizationContext(prisma, membership.organizationId, (transaction) =>
      transaction.membership.findMany({
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          role: true,
          createdAt: true,
          user: { select: { id: true, email: true, displayName: true } },
        },
      }),
    );
    response.status(200).json({ members });
  },
);

export const rolePermissions: Record<Role, string[]> = {
  OWNER: ["organization:manage", "members:manage", "finance:read", "finance:write", "reconciliation:approve", "audit:read"],
  ADMIN: ["members:manage", "finance:read", "finance:write", "reconciliation:approve", "audit:read"],
  FINANCE_MANAGER: ["finance:read", "finance:write", "reconciliation:approve", "audit:read"],
  ACCOUNTANT: ["finance:read", "finance:write"],
  AUDITOR: ["finance:read", "audit:read"],
};
