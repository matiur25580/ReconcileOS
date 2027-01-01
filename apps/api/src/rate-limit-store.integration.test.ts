import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { PostgresRateLimitStore } from "./rate-limit-store.js";

const databaseUrl = process.env.DATABASE_URL;

describe.skipIf(!databaseUrl)("PostgreSQL shared rate-limit store", () => {
  const firstInstance = new PostgresRateLimitStore(databaseUrl);
  const secondInstance = new PostgresRateLimitStore(databaseUrl);

  afterAll(async () => {
    await Promise.all([firstInstance.shutdown(), secondInstance.shutdown()]);
  });

  it("shares atomic counters between independent API instances", async () => {
    const key = `integration-test:${randomUUID()}`;
    try {
      const first = await firstInstance.increment(key);
      const second = await secondInstance.increment(key);
      const third = await firstInstance.increment(key);

      expect(first.totalHits).toBe(1);
      expect(second.totalHits).toBe(2);
      expect(third.totalHits).toBe(3);
      expect(first.resetTime).toBeInstanceOf(Date);
      expect(second.resetTime).toBeInstanceOf(Date);
      expect(third.resetTime).toBeInstanceOf(Date);
      expect(first.resetTime?.getTime()).toBe(second.resetTime?.getTime());
      expect(second.resetTime?.getTime()).toBe(third.resetTime?.getTime());
    } finally {
      await firstInstance.resetKey(key);
    }
  });

  it("preserves every increment under concurrent requests across independent instances", async () => {
    const key = `integration-test:concurrent:${randomUUID()}`;
    const increments = 40;
    try {
      const responses = await Promise.all(
        Array.from({ length: increments }, (_, index) =>
          (index % 2 === 0 ? firstInstance : secondInstance).increment(key),
        ),
      );

      expect(responses).toHaveLength(increments);
      expect(Math.max(...responses.map((response) => response.totalHits))).toBe(increments);
      expect(new Set(responses.map((response) => response.totalHits)).size).toBe(increments);
    } finally {
      await firstInstance.resetKey(key);
    }
  });

  it("resets an individual key without affecting another counter", async () => {
    const keyA = `integration-test:${randomUUID()}`;
    const keyB = `integration-test:${randomUUID()}`;
    try {
      await firstInstance.increment(keyA);
      await firstInstance.increment(keyB);
      await secondInstance.resetKey(keyA);

      expect((await firstInstance.increment(keyA)).totalHits).toBe(1);
      expect((await secondInstance.increment(keyB)).totalHits).toBe(2);
    } finally {
      await Promise.all([firstInstance.resetKey(keyA), firstInstance.resetKey(keyB)]);
    }
  });
});
