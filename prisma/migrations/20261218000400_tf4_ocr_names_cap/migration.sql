-- TF4 review 5: unpricedModels is capped per job; record when more names were seen than kept.
ALTER TABLE "TaxOcrJob" ADD COLUMN "unpricedModelsTruncated" BOOLEAN NOT NULL DEFAULT false;
