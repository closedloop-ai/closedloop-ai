import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { InsightsSection } from "@closedloop-ai/loops-api/insights";
import {
  ArtifactRefMethod,
  ArtifactRefRelation,
} from "@repo/api/src/types/session-artifact-link";
import { test } from "vitest";
import { computeLocalInsights } from "../src/main/database/local-insights.js";
import { openInsightsDb } from "./local-insights-test-helpers.js";

process.env.TZ = "America/Chicago";

const NOW = new Date("2026-06-22T00:00:00.000Z");

const SESSION_START_OFFSET_FORM = "2026-06-20T15:00:00+05:00";
const SESSION_START_INSTANT = "2026-06-20T10:00:00.000Z";
const PR_OBSERVED_CANONICAL = "2026-06-20T11:00:00.000Z";
const ONE_HOUR_MS = 3_600_000;

const INSERT_SESSION =
  "INSERT INTO sessions (id, status, started_at) VALUES ($1, 'completed', $2)";

const INSERT_PR_ARTIFACT = `INSERT INTO artifacts
     (id, identity_key, kind, repo_full_name, pr_number,
      observed_at, created_at, last_seen_at)
   VALUES ($1, $2, 'pull_request', 'east/repo', $3, $4, $4, $4)`;

const INSERT_LINK = `INSERT INTO session_artifact_links
     (id, session_id, artifact_id, relation, method, evidence,
      extractor_version, observed_at, created_at)
   VALUES ($1, $2, $3, $4, $5, '{}', 1, $6, $6)`;

test("ISS-5427: a canonical PR observation still counts against an offset-form session start east of UTC", async () => {
  const { dir, db, prisma } = await openInsightsDb("local-insights-ttm-east-");
  try {
    assert.ok(
      Date.parse(PR_OBSERVED_CANONICAL) > Date.parse(SESSION_START_OFFSET_FORM),
      "fixture must make the PR observation the LATER instant"
    );
    assert.ok(
      PR_OBSERVED_CANONICAL < SESSION_START_OFFSET_FORM,
      "fixture must make the PR observation sort EARLIER byte-wise"
    );

    await db.query(INSERT_SESSION, ["s-east", SESSION_START_OFFSET_FORM]);
    await db.query(INSERT_PR_ARTIFACT, [
      "pr-east",
      "pr:east/repo:1",
      1,
      PR_OBSERVED_CANONICAL,
    ]);
    await db.query(INSERT_LINK, [
      "link-east",
      "s-east",
      "pr-east",
      ArtifactRefRelation.Created,
      ArtifactRefMethod.PrCreateOutput,
      PR_OBSERVED_CANONICAL,
    ]);

    const delivery = await computeLocalInsights(
      prisma,
      InsightsSection.Delivery,
      "90",
      NOW
    );

    assert.equal(
      Date.parse(PR_OBSERVED_CANONICAL) - Date.parse(SESSION_START_INSTANT),
      ONE_HOUR_MS
    );
    assert.equal(
      delivery.kpis.find((k) => k.key === "ttm")?.value,
      ONE_HOUR_MS,
      "the byte-wise gate dropped this PR, leaving the median at the 0 fallback"
    );
    assert.ok(
      delivery.charts.meanTimeToMerge,
      "hasTtmEvidence must be true — the cohort is not empty"
    );
  } finally {
    await prisma.disconnect();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-5427: the creating session still wins the one-row-per-PR tiebreak when its start is offset-form", async () => {
  const { dir, db, prisma } = await openInsightsDb("local-insights-ttm-tie-");
  try {
    const referencingStart = "2026-06-20T09:00:00.000Z";
    await db.query(INSERT_SESSION, ["s-creator", SESSION_START_OFFSET_FORM]);
    await db.query(INSERT_SESSION, ["s-referencer", referencingStart]);
    await db.query(INSERT_PR_ARTIFACT, [
      "pr-multi",
      "pr:east/repo:2",
      2,
      PR_OBSERVED_CANONICAL,
    ]);
    await db.query(INSERT_LINK, [
      "link-creator",
      "s-creator",
      "pr-multi",
      ArtifactRefRelation.Created,
      ArtifactRefMethod.PrCreateOutput,
      PR_OBSERVED_CANONICAL,
    ]);
    await db.query(INSERT_LINK, [
      "link-referencer",
      "s-referencer",
      "pr-multi",
      ArtifactRefRelation.Referenced,
      ArtifactRefMethod.PrCreateOutput,
      PR_OBSERVED_CANONICAL,
    ]);

    const delivery = await computeLocalInsights(
      prisma,
      InsightsSection.Delivery,
      "90",
      NOW
    );

    assert.equal(
      delivery.kpis.find((k) => k.key === "ttm")?.value,
      ONE_HOUR_MS,
      "the referencing session's 2h latency won rn = 1 after the creator was byte-filtered out"
    );
  } finally {
    await prisma.disconnect();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
