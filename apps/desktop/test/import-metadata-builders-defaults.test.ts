import { describe, expect, it } from "vitest";
import {
  Harness,
  type NormalizedSession,
} from "../src/main/collectors/types.js";
import {
  buildImportMetadata,
  buildSubagentMetadata,
  importEventData,
  subagentRowSpan,
} from "../src/main/database/import-metadata-builders.js";
import { makeSession } from "./normalized-session-test-utils.js";

const NOW = "2026-03-01T00:00:00.000Z";

describe("buildImportMetadata defaults for an older payload shape", () => {
  it("fills every absent field with its stated default", () => {
    const legacy: Partial<NormalizedSession> = {
      version: undefined,
      slug: undefined,
      gitBranch: undefined,
      userMessages: undefined,
      assistantMessages: undefined,
      entrypoint: undefined,
      permissionMode: undefined,
      thinkingBlockCount: undefined,
      teams: undefined,
      plans: undefined,
      usageExtras: undefined,
      compactions: undefined,
      messages: undefined,
      tokenSeries: undefined,
      diffStats: undefined,
      slashCommands: undefined,
      artifacts: undefined,
      parseQuality: undefined,
    };
    const session: NormalizedSession = {
      ...makeSession({ sessionId: "legacy-shape" }),
      ...legacy,
    };
    const metadata: unknown = JSON.parse(
      buildImportMetadata(session, Harness.Codex)
    );
    expect(metadata).toEqual({
      version: null,
      slug: null,
      gitBranch: null,
      userMessages: 0,
      assistantMessages: 0,
      entrypoint: Harness.Codex,
      permissionMode: null,
      thinkingBlockCount: 0,
      teams: [],
      plans: [],
      usageExtras: { service_tiers: [], speeds: [], inference_geos: [] },
      compactions: [],
      messages: [],
      tokenSeries: [],
      diffStats: null,
      slashCommands: [],
      artifacts: { prs: [], issues: [], repo: null },
      parseQuality: null,
    });
  });
});

describe("importEventData", () => {
  it("returns null for null and undefined input", () => {
    expect(importEventData(null)).toBeNull();
    expect(importEventData(undefined)).toBeNull();
  });
});

describe("buildSubagentMetadata", () => {
  it("omits ancestry when none is given and records the transcript file id", () => {
    const text = buildSubagentMetadata({ id: "sub-1", name: "worker" });
    expect(text).toBe(JSON.stringify({ transcriptFileId: "sub-1" }));
  });
});

describe("subagentRowSpan fallbacks", () => {
  it("falls back to the session start and end when the subagent has none", () => {
    const session = makeSession({
      sessionId: "span-session",
      startedAt: "2026-01-01T00:00:00.000Z",
      endedAt: "2026-01-01T00:10:00.000Z",
    });
    expect(
      subagentRowSpan({ id: "s", name: "s" }, undefined, session, NOW)
    ).toEqual({
      startedAt: "2026-01-01T00:00:00.000Z",
      endedAt: "2026-01-01T00:10:00.000Z",
    });
  });

  it("uses now as the end and null as the start when neither carries a time", () => {
    const session = makeSession({
      sessionId: "span-empty",
      startedAt: null,
      endedAt: null,
    });
    expect(
      subagentRowSpan({ id: "s", name: "s" }, undefined, session, NOW)
    ).toEqual({ startedAt: null, endedAt: NOW });
  });
});
