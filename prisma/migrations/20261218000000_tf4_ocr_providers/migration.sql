-- TF4 · OCR via OpenAI, Claude or Gemini: record the model and the cost per job.
ALTER TABLE "TaxOcrJob" ADD COLUMN "costMicros" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "TaxOcrJob" ADD COLUMN "model" TEXT;

-- Jobs before this change all ran on gpt-4o-mini ($0.15 / $0.60 per 1M tokens = micro-USD per token).
UPDATE "TaxOcrJob"
SET "model" = 'gpt-4o-mini',
    "costMicros" = ROUND("inputTokens" * 0.15 + "outputTokens" * 0.60)
WHERE "model" IS NULL AND ("inputTokens" > 0 OR "outputTokens" > 0);
