import { Pool } from "pg";
import type { IncrementResponse, Options, Store } from "express-rate-limit";

/**
 * PostgreSQL-backed store shared by every API instance using the same database.
 * The UPSERT is atomic, so concurrent workers cannot lose increments.
 */
export class PostgresRateLimitStore implements Store {
  private readonly pool: Pool;
  private windowMs = 15 * 60 * 1000;
  private operationsSinceCleanup = 0;

  constructor(connectionString = process.env.DATABASE_URL) {
    if (!connectionString) {
      throw new Error("DATABASE_URL is required for the shared rate-limit store");
    }
    this.pool = new Pool({
      connectionString,
      max: 3,
      connectionTimeoutMillis: 5_000,
      idleTimeoutMillis: 30_000,
      application_name: "reconcileos-rate-limit",
    });
  }

  init(options: Options): void {
    this.windowMs = options.windowMs;
  }

  async increment(key: string): Promise<IncrementResponse> {
    const result = await this.pool.query<{ hits: number; reset_at: Date }>(
      `INSERT INTO reconcileos_rate_limits (key, hits, reset_at)
       VALUES ($1, 1, NOW() + ($2 * INTERVAL '1 millisecond'))
       ON CONFLICT (key) DO UPDATE
       SET
         hits = CASE
           WHEN reconcileos_rate_limits.reset_at <= NOW() THEN 1
           ELSE reconcileos_rate_limits.hits + 1
         END,
         reset_at = CASE
           WHEN reconcileos_rate_limits.reset_at <= NOW()
             THEN NOW() + ($2 * INTERVAL '1 millisecond')
           ELSE reconcileos_rate_limits.reset_at
         END
       RETURNING hits, reset_at`,
      [key, this.windowMs],
    );

    this.operationsSinceCleanup += 1;
    if (this.operationsSinceCleanup >= 1_000) {
      this.operationsSinceCleanup = 0;
      void this.pool.query(
        "DELETE FROM reconcileos_rate_limits WHERE reset_at < NOW() - INTERVAL '1 day'",
      ).catch(() => {
        // Cleanup is best-effort; request accounting has already committed.
      });
    }

    const row = result.rows[0];
    if (!row) throw new Error("Rate-limit counter was not returned by PostgreSQL");
    return { totalHits: Number(row.hits), resetTime: new Date(row.reset_at) };
  }

  async decrement(key: string): Promise<void> {
    await this.pool.query(
      "UPDATE reconcileos_rate_limits SET hits = GREATEST(hits - 1, 0) WHERE key = $1",
      [key],
    );
  }

  async resetKey(key: string): Promise<void> {
    await this.pool.query("DELETE FROM reconcileos_rate_limits WHERE key = $1", [key]);
  }

  async shutdown(): Promise<void> {
    await this.pool.end();
  }
}
