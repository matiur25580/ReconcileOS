CREATE TABLE "reconcileos_rate_limits" (
  "key" TEXT NOT NULL,
  "hits" INTEGER NOT NULL DEFAULT 0,
  "reset_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "reconcileos_rate_limits_pkey" PRIMARY KEY ("key"),
  CONSTRAINT "reconcileos_rate_limits_hits_nonnegative" CHECK ("hits" >= 0)
);

CREATE INDEX "reconcileos_rate_limits_reset_at_idx"
  ON "reconcileos_rate_limits"("reset_at");
