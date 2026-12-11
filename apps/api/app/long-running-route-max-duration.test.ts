import { LONG_RUNNING_API_TIMEOUT_MS } from "@repo/api/src/types/long-running-api-timeout";
import { DD_LOG_INTAKE_TIMEOUT_MS } from "@repo/database/scripts/migrate-telemetry";
import { TASK_EXTRACTION_TIMEOUT_MS } from "@repo/linear";
import { describe, expect, it } from "vitest";
import { maxDuration as selectedPullRequestDiffMaxDuration } from "./branches/[id]/selected-pull-request/diff/route";
import { maxDuration as selectedPullRequestFilesMaxDuration } from "./branches/[id]/selected-pull-request/files/route";
import { maxDuration as documentMergeMaxDuration } from "./documents/merge/route";
import { MERGE_REQUEST_TIMEOUT_MS } from "./documents/merge-service";
import { maxDuration as githubBackfillMaxDuration } from "./integrations/github/backfill/route";
import { maxDuration as googleImportMaxDuration } from "./integrations/google/import/route";
import { maxDuration as linearExportMaxDuration } from "./integrations/linear/export/route";
import {
  ENSURE_DEADLINE_RESERVE_MS,
  ENSURE_ROUTE_CEILING_MS,
} from "./preview-schemas/ensure/constants";
import { maxDuration as previewSchemaEnsureMaxDuration } from "./preview-schemas/ensure/route";

const LONG_RUNNING_MAX_DURATION_SECONDS = LONG_RUNNING_API_TIMEOUT_MS / 1000;

describe("long-running routes declare the client deadline's ceiling", () => {
  it("selected-PR reads run under the ceiling their shared hooks wait for", () => {
    expect(selectedPullRequestFilesMaxDuration).toBe(
      LONG_RUNNING_MAX_DURATION_SECONDS
    );
    expect(selectedPullRequestDiffMaxDuration).toBe(
      LONG_RUNNING_MAX_DURATION_SECONDS
    );
  });

  it("GitHub backfill runs under the 5-minute ceiling the client waits for", () => {
    expect(githubBackfillMaxDuration).toBe(LONG_RUNNING_MAX_DURATION_SECONDS);
  });

  it("Google Drive folder import runs under the 5-minute ceiling the client waits for", () => {
    expect(googleImportMaxDuration).toBe(LONG_RUNNING_MAX_DURATION_SECONDS);
  });

  it("preview-schema ensure declares the 5-minute ceiling its bootstrap needs", () => {
    expect(previewSchemaEnsureMaxDuration).toBe(
      LONG_RUNNING_MAX_DURATION_SECONDS
    );
  });

  it("the ensure ceiling constant tracks the declared maxDuration", () => {
    expect(ENSURE_ROUTE_CEILING_MS).toBe(previewSchemaEnsureMaxDuration * 1000);
  });

  it("keeps the ensure reserve between the flush it must outlast and the budget it costs", () => {
    expect(ENSURE_DEADLINE_RESERVE_MS).toBeGreaterThan(
      DD_LOG_INTAKE_TIMEOUT_MS
    );
    expect(ENSURE_DEADLINE_RESERVE_MS).toBeLessThanOrEqual(
      ENSURE_ROUTE_CEILING_MS / 20
    );
  });
});

describe("LLM write routes bound their generation inside a declared ceiling", () => {
  it("document merge declares a ceiling its generation deadline fits inside", () => {
    expect(documentMergeMaxDuration).toBe(LONG_RUNNING_MAX_DURATION_SECONDS);
    expect(MERGE_REQUEST_TIMEOUT_MS).toBeLessThan(
      documentMergeMaxDuration * 1000
    );
  });

  it("Linear export declares a ceiling its extraction deadline fits inside", () => {
    expect(linearExportMaxDuration).toBe(LONG_RUNNING_MAX_DURATION_SECONDS);
    expect(TASK_EXTRACTION_TIMEOUT_MS).toBeLessThan(
      linearExportMaxDuration * 1000
    );
  });

  it("leaves at least half the ceiling to the Linear fan-out", () => {
    expect(TASK_EXTRACTION_TIMEOUT_MS).toBeLessThanOrEqual(
      (linearExportMaxDuration * 1000) / 2
    );
  });
});
