-- TF4: separate monthly quota for tax-document OCR (was shared with slip OCR in ocrCount).
ALTER TABLE "UsageQuota" ADD COLUMN "taxOcrCount" INTEGER NOT NULL DEFAULT 0;
