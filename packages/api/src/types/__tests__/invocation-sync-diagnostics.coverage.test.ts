import { describe, expect, it } from "vitest";
import {
  INVOCATION_SYNC_MISSING_PARENTS_CATEGORY,
  InvocationSyncParentStatus,
  invocationSyncDiagnosticIdSchema,
  invocationSyncMissingParentsSchema,
  invocationSyncParentSchema,
} from "../invocation-sync-diagnostics";

const REDACTED = "[redacted]";
const SECRET_SHAPED = "sk_live_abc123def456";
const OBSERVED_AT = "2026-11-07T00:00:00Z";

function part(overrides: Record<string, unknown> = {}) {
  return {
    externalSessionId: "sess-1",
    externalGenerationId: "gen-1",
    partIndex: 0,
    partHash: "hash.1",
    attemptCount: 1,
    permanentAttemptCount: 0,
    ...overrides,
  };
}

function payload(overrides: Record<string, unknown> = {}) {
  return {
    computeTargetId: "ct_1",
    sessionSourceKey: "claude:abc",
    observedAt: OBSERVED_AT,
    parts: [part()],
    ...overrides,
  };
}

describe("invocationSyncDiagnosticIdSchema", () => {
  it("keeps a safe id unchanged", () => {
    expect(invocationSyncDiagnosticIdSchema.parse("a-B_9.c:d")).toBe(
      "a-B_9.c:d"
    );
  });

  it("keeps an id of exactly 200 chars", () => {
    const value = "a".repeat(200);
    expect(invocationSyncDiagnosticIdSchema.parse(value)).toBe(value);
  });

  it("redacts an id longer than 200 chars", () => {
    expect(invocationSyncDiagnosticIdSchema.parse("a".repeat(201))).toBe(
      REDACTED
    );
  });

  it("redacts an id with characters outside the allowed set", () => {
    expect(invocationSyncDiagnosticIdSchema.parse("has space")).toBe(REDACTED);
    expect(invocationSyncDiagnosticIdSchema.parse("a/b")).toBe(REDACTED);
  });

  it("redacts an empty string (pattern needs one char)", () => {
    expect(invocationSyncDiagnosticIdSchema.parse("")).toBe(REDACTED);
  });

  it("redacts a secret-shaped id that passes the char pattern", () => {
    expect(invocationSyncDiagnosticIdSchema.parse(SECRET_SHAPED)).toBe(
      REDACTED
    );
  });

  it("rejects a non-string", () => {
    expect(invocationSyncDiagnosticIdSchema.safeParse(5).success).toBe(false);
  });
});

describe("invocationSyncParentSchema", () => {
  const base = {
    externalSessionId: "sess-1",
    sessionPresent: true,
    outboxStatus: InvocationSyncParentStatus.Pending,
  };

  it.each(Object.values(InvocationSyncParentStatus))(
    "keeps known status %s",
    (status) => {
      expect(
        invocationSyncParentSchema.parse({ ...base, outboxStatus: status })
          .outboxStatus
      ).toBe(status);
    }
  );

  it("maps an unknown status to Unknown", () => {
    expect(
      invocationSyncParentSchema.parse({ ...base, outboxStatus: "delivered" })
        .outboxStatus
    ).toBe(InvocationSyncParentStatus.Unknown);
  });

  it("strips unknown keys and redacts lastError", () => {
    const parsed = invocationSyncParentSchema.parse({
      ...base,
      lastError: "bad thing happened",
      extra: 1,
    });
    expect(parsed.lastError).toBe(REDACTED);
    expect("extra" in parsed).toBe(false);
  });

  it("accepts optional fields", () => {
    const parsed = invocationSyncParentSchema.parse({
      ...base,
      attemptCount: 0,
      nextAttemptAt: OBSERVED_AT,
      nextAttemptAtInvalid: false,
    });
    expect(parsed.attemptCount).toBe(0);
    expect(parsed.nextAttemptAt).toBe(OBSERVED_AT);
    expect(parsed.nextAttemptAtInvalid).toBe(false);
  });

  it.each([
    ["attemptCount", -1],
    ["attemptCount", 1.5],
    ["attemptCount", Number.MAX_SAFE_INTEGER + 2],
    ["nextAttemptAt", "not a date"],
    ["sessionPresent", "yes"],
  ])("rejects bad %s=%s with the issue path", (key, value) => {
    const result = invocationSyncParentSchema.safeParse({
      ...base,
      [key]: value,
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual([key]);
  });
});

describe("invocationSyncMissingParentsSchema", () => {
  it("parses a minimal payload", () => {
    const parsed = invocationSyncMissingParentsSchema.parse(payload());
    expect(parsed.parts).toHaveLength(1);
    expect(parsed.parts[0]?.parent).toBeUndefined();
  });

  it("parses a part with a parent and created-at flags", () => {
    const parsed = invocationSyncMissingParentsSchema.parse(
      payload({
        parentReadFailed: true,
        parts: [
          part({
            createdAt: OBSERVED_AT,
            createdAtInvalid: false,
            parent: {
              externalSessionId: "p",
              sessionPresent: false,
              outboxStatus: "nope",
            },
          }),
        ],
      })
    );
    expect(parsed.parentReadFailed).toBe(true);
    expect(parsed.parts[0]?.createdAt).toBe(OBSERVED_AT);
    expect(parsed.parts[0]?.createdAtInvalid).toBe(false);
    expect(parsed.parts[0]?.parent?.outboxStatus).toBe(
      InvocationSyncParentStatus.Unknown
    );
  });

  it("rejects zero parts", () => {
    const result = invocationSyncMissingParentsSchema.safeParse(
      payload({ parts: [] })
    );
    expect(result.error?.issues[0]?.path).toEqual(["parts"]);
  });

  it("accepts ten parts and rejects eleven", () => {
    const ten = Array.from({ length: 10 }, (_, i) => part({ partIndex: i }));
    expect(
      invocationSyncMissingParentsSchema.safeParse(payload({ parts: ten }))
        .success
    ).toBe(true);
    const result = invocationSyncMissingParentsSchema.safeParse(
      payload({ parts: [...ten, part()] })
    );
    expect(result.error?.issues[0]?.path).toEqual(["parts"]);
  });

  it.each([
    ["partIndex", -1],
    ["attemptCount", 0.5],
    ["permanentAttemptCount", -1],
    ["createdAt", "yesterday"],
  ])("rejects bad part %s", (key, value) => {
    const result = invocationSyncMissingParentsSchema.safeParse(
      payload({ parts: [part({ [key]: value })] })
    );
    expect(result.error?.issues[0]?.path).toEqual(["parts", 0, key]);
  });

  it("rejects a bad observedAt", () => {
    const result = invocationSyncMissingParentsSchema.safeParse(
      payload({ observedAt: "now" })
    );
    expect(result.error?.issues[0]?.path).toEqual(["observedAt"]);
  });

  it("exports the log category", () => {
    expect(INVOCATION_SYNC_MISSING_PARENTS_CATEGORY).toBe(
      "sync.invocation.missing_parents"
    );
  });
});
