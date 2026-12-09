import type { ActivityBucket } from "@repo/api/src/types/activity-bucket";
import { AgentSessionSyncMode } from "@repo/api/src/types/agent-session";
import { describe, expect, it } from "vitest";
import {
  activityBucketSchema,
  parseDesktopAgentSessionsPayload,
} from "./desktop-agent-sessions-schema";

const AGENT_SESSION_SYNC_SCHEMA_VERSION = 2 as const;

const BIN_START_MS = Date.UTC(2026, 5, 10, 9, 0, 0);
const BIN_END_MS = Date.UTC(2026, 5, 10, 9, 5, 0);

const ACTIVITY_BUCKET_WIRE_KEYS: Record<
  keyof Omit<ActivityBucket, "key">,
  unknown
> = activityBucketSchema.shape;

function buildPayload(bucket: Record<string, unknown>): unknown {
  return {
    schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
    batchId: "00000000-0000-4000-8000-000000000001",
    syncMode: AgentSessionSyncMode.Incremental,
    sessionCount: 1,
    sessions: [
      {
        externalSessionId: "sess-1",
        status: "active",
        startedAt: "2026-06-10T10:00:00.000Z",
        updatedAt: "2026-06-10T11:00:00.000Z",
        agents: [],
        events: [],
        tokenUsageByModel: [],
        activityBuckets: [
          {
            label: "9:00 AM",
            cIn: 1,
            cOut: 0.5,
            cCache: 0.5,
            total: 2,
            toolStart: 1,
            tl0: 0,
            byModel: { "gpt-5.5": { cIn: 1, cOut: 0.5, cCache: 0.5 } },
            ...bucket,
          },
        ],
      },
    ],
  };
}

function parseFirstBucket(bucket: Record<string, unknown>) {
  const parsed = parseDesktopAgentSessionsPayload(buildPayload(bucket));
  if (!parsed.ok) {
    throw new Error(`payload did not parse: ${JSON.stringify(parsed)}`);
  }
  return parsed.payload.sessions[0].activityBuckets?.[0];
}

describe("desktop sync schema — activity-bucket producer bin bounds (#4949)", () => {
  it("carries a bin's own bounds through the ingress unchanged", () => {
    const bucket = parseFirstBucket({
      binStartMs: BIN_START_MS,
      binEndMs: BIN_END_MS,
    });

    expect(bucket?.binStartMs).toBe(BIN_START_MS);
    expect(bucket?.binEndMs).toBe(BIN_END_MS);
  });

  it("preserves omission for a desktop build that predates the bounds", () => {
    const bucket = parseFirstBucket({});

    expect(bucket).toBeDefined();
    expect(bucket?.binStartMs).toBeUndefined();
    expect(bucket?.binEndMs).toBeUndefined();
    expect(Object.hasOwn(bucket ?? {}, "binStartMs")).toBe(false);
  });

  it("accepts a bucket carrying only one of the two bounds", () => {
    const bucket = parseFirstBucket({ binStartMs: BIN_START_MS });

    expect(bucket?.binStartMs).toBe(BIN_START_MS);
    expect(bucket?.binEndMs).toBeUndefined();
  });

  it("rejects a non-finite bound rather than storing it", () => {
    const parsed = parseDesktopAgentSessionsPayload(
      buildPayload({
        binStartMs: Number.POSITIVE_INFINITY,
        binEndMs: BIN_END_MS,
      })
    );

    expect(parsed.ok).toBe(false);
  });

  it("declares a schema entry for every wire field of the bucket shape", () => {
    expect(Object.keys(ACTIVITY_BUCKET_WIRE_KEYS)).toEqual(
      expect.arrayContaining(["binStartMs", "binEndMs"])
    );
  });
});
