import { METADATA_MESSAGES_TRUNCATED_KEY } from "@repo/lib/session-trace/transcript";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  logWarn: vi.fn(),
}));

vi.mock("@repo/observability/log", () => ({
  log: { warn: mocks.logWarn, error: vi.fn(), info: vi.fn() },
}));

import {
  countDegradedMetadataSessions,
  degradedMetadataThrottle,
  METADATA_DEGRADED_EVENT,
  mergeDegradedMetadata,
  reportDegradedMetadata,
  resolveWithheldMetadataKeys,
} from "./degraded-metadata-merge";
import { sanitizeMetadataForPersist } from "./metadata-sanitizer";

const ORGANIZATION_ID = "org-degraded-merge";
const COMPUTE_TARGET_ID = "target-degraded-merge";

describe("resolveWithheldMetadataKeys", () => {
  it("reads an absent or null declaration as no declaration", () => {
    expect(resolveWithheldMetadataKeys(undefined)).toEqual([]);
    expect(resolveWithheldMetadataKeys(null)).toEqual([]);
    expect(resolveWithheldMetadataKeys([])).toEqual([]);
  });

  it("dedupes, and keeps the empty-string key the compactor can retain", () => {
    expect(
      resolveWithheldMetadataKeys([
        "usageExtras",
        "",
        "usageExtras",
        "entrypoint",
      ])
    ).toEqual(["usageExtras", "", "entrypoint"]);
  });

  it("reads a lone empty-string key as a real declaration, not an empty one", () => {
    expect(resolveWithheldMetadataKeys([""])).toEqual([""]);
  });

  it("reads a non-array as no declaration rather than throwing", () => {
    expect(
      resolveWithheldMetadataKeys("usageExtras" as unknown as readonly string[])
    ).toEqual([]);
  });
});

describe("mergeDegradedMetadata", () => {
  it("reinstates a withheld key the stored row still holds", () => {
    expect(
      mergeDegradedMetadata({
        stored: { entrypoint: "cli", usageExtras: { webSearchRequests: 7 } },
        incoming: { entrypoint: "cli" },
        withheldKeys: ["usageExtras"],
      })
    ).toEqual({ entrypoint: "cli", usageExtras: { webSearchRequests: 7 } });
  });

  it("drops a stored key that was neither sent nor declared withheld", () => {
    expect(
      mergeDegradedMetadata({
        stored: { entrypoint: "cli", permissionMode: "acceptEdits" },
        incoming: { entrypoint: "cli" },
        withheldKeys: ["usageExtras"],
      })
    ).toEqual({ entrypoint: "cli" });
  });

  it("returns the incoming blob untouched when nothing is declared", () => {
    const incoming = { entrypoint: "cli" };
    expect(
      mergeDegradedMetadata({
        stored: { entrypoint: "cli", usageExtras: { webSearchRequests: 7 } },
        incoming,
        withheldKeys: [],
      })
    ).toBe(incoming);
  });

  it("prefers the incoming value for a key the payload both sent and listed", () => {
    expect(
      mergeDegradedMetadata({
        stored: { entrypoint: "stale" },
        incoming: { entrypoint: "cli" },
        withheldKeys: ["entrypoint"],
      })
    ).toEqual({ entrypoint: "cli" });
  });

  it("treats a stored array or primitive as nothing to preserve", () => {
    const incoming = { entrypoint: "cli" };
    expect(
      mergeDegradedMetadata({
        stored: ["usageExtras"],
        incoming,
        withheldKeys: ["usageExtras"],
      })
    ).toBe(incoming);
    expect(
      mergeDegradedMetadata({
        stored: 42,
        incoming,
        withheldKeys: ["usageExtras"],
      })
    ).toBe(incoming);
  });

  it("preserves a withheld key even when the payload carried no metadata at all", () => {
    expect(
      mergeDegradedMetadata({
        stored: { usageExtras: { webSearchRequests: 7 } },
        incoming: null,
        withheldKeys: ["usageExtras"],
      })
    ).toEqual({ usageExtras: { webSearchRequests: 7 } });
  });

  it("reinstates a withheld key whose name is an Object.prototype member", () => {
    expect(
      mergeDegradedMetadata({
        stored: { constructor: "harness-v2", toString: "cli" },
        incoming: { entrypoint: "cli" },
        withheldKeys: ["constructor", "toString"],
      })
    ).toEqual({
      entrypoint: "cli",
      constructor: "harness-v2",
      toString: "cli",
    });
  });

  it("does not hand an Object.prototype function to a key the stored blob lacks", () => {
    const merged = mergeDegradedMetadata({
      stored: { entrypoint: "cli" },
      incoming: { entrypoint: "cli" },
      withheldKeys: ["toString"],
    });

    expect(merged).toEqual({ entrypoint: "cli" });
    expect(Object.hasOwn(merged ?? {}, "toString")).toBe(false);
  });

  it("reinstates a withheld empty-string key from the stored row", () => {
    expect(
      mergeDegradedMetadata({
        stored: { entrypoint: "cli", "": 42 },
        incoming: { entrypoint: "cli" },
        withheldKeys: resolveWithheldMetadataKeys([""]),
      })
    ).toEqual({ entrypoint: "cli", "": 42 });
  });

  it("does not let a stored `__proto__` reparent the merged object", () => {
    const stored = JSON.parse(
      '{"__proto__":{"polluted":true},"usageExtras":{"webSearchRequests":7}}'
    );
    const merged = mergeDegradedMetadata({
      stored,
      incoming: { entrypoint: "cli" },
      withheldKeys: ["__proto__", "usageExtras"],
    });

    expect(Reflect.ownKeys(merged ?? {}).sort()).toEqual(
      ["__proto__", "entrypoint", "usageExtras"].sort()
    );
    expect(merged?.entrypoint).toEqual("cli");
    expect(merged?.usageExtras).toEqual({ webSearchRequests: 7 });
    expect(Object.getPrototypeOf(merged ?? {})).toBe(Object.prototype);
    expect(Object.hasOwn(merged ?? {}, "polluted")).toBe(false);
    expect(merged?.polluted).toBeUndefined();
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("returns the incoming blob when a declared key is absent from the stored row too", () => {
    const incoming = { entrypoint: "cli" };
    expect(
      mergeDegradedMetadata({
        stored: { entrypoint: "cli" },
        incoming,
        withheldKeys: ["usageExtras"],
      })
    ).toBe(incoming);
  });
});

describe("countDegradedMetadataSessions", () => {
  const DEGRADED = {
    externalSessionId: "ext-degraded",
    metadataWithheldKeys: ["usageExtras"],
  };
  const CLEAN = { externalSessionId: "ext-clean" };

  it("counts only a declaring session whose slice committed", () => {
    expect(
      countDegradedMetadataSessions(
        [DEGRADED, CLEAN],
        ["ext-degraded", "ext-clean"]
      )
    ).toBe(1);
  });

  it("does not count a declaring session whose slice never committed", () => {
    expect(
      countDegradedMetadataSessions([DEGRADED, CLEAN], ["ext-clean"])
    ).toBe(0);
  });

  it("counts nothing when the batch committed nothing", () => {
    expect(countDegradedMetadataSessions([DEGRADED], [])).toBe(0);
  });
});

describe("reportDegradedMetadata", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    degradedMetadataThrottle.clear();
  });

  it("raises the monitored event for a batch that landed a degraded blob", () => {
    reportDegradedMetadata(
      { organizationId: ORGANIZATION_ID, computeTargetId: COMPUTE_TARGET_ID },
      2
    );

    expect(mocks.logWarn).toHaveBeenCalledTimes(1);
    expect(mocks.logWarn).toHaveBeenCalledWith(METADATA_DEGRADED_EVENT, {
      organizationId: ORGANIZATION_ID,
      computeTargetId: COMPUTE_TARGET_ID,
      degradedSessionCount: 2,
      occurrences: 1,
    });
  });

  it("stays silent when no session degraded", () => {
    reportDegradedMetadata(
      { organizationId: ORGANIZATION_ID, computeTargetId: COMPUTE_TARGET_ID },
      0
    );

    expect(mocks.logWarn).not.toHaveBeenCalled();
  });

  it("collapses repetition on the same key inside one window", () => {
    for (let attempt = 0; attempt < 5; attempt++) {
      reportDegradedMetadata(
        { organizationId: ORGANIZATION_ID, computeTargetId: COMPUTE_TARGET_ID },
        1
      );
    }

    expect(mocks.logWarn).toHaveBeenCalledTimes(1);
  });

  it("still emits for a different compute target in the same window", () => {
    reportDegradedMetadata(
      { organizationId: ORGANIZATION_ID, computeTargetId: COMPUTE_TARGET_ID },
      1
    );
    reportDegradedMetadata(
      { organizationId: ORGANIZATION_ID, computeTargetId: "target-other" },
      1
    );

    expect(mocks.logWarn).toHaveBeenCalledTimes(2);
  });
});

describe("mergeDegradedMetadata messagesTruncated (ISS-12667)", () => {
  const cappedMessages = Array.from({ length: 100 }, () => ({
    role: "assistant",
    timestamp: "2026-06-15T10:00:00.000Z",
  }));
  const stored = {
    entrypoint: "cli",
    messages: cappedMessages,
    [METADATA_MESSAGES_TRUNCATED_KEY]: true,
  };

  it("reinstates the stored mark with a withheld messages array", () => {
    const incoming = sanitizeMetadataForPersist({
      entrypoint: "cli",
      [METADATA_MESSAGES_TRUNCATED_KEY]: true,
    });

    const merged = mergeDegradedMetadata({
      stored,
      incoming,
      withheldKeys: ["messages"],
    });

    expect(incoming).not.toHaveProperty(METADATA_MESSAGES_TRUNCATED_KEY);
    expect(merged?.messages).toHaveLength(100);
    expect(merged?.[METADATA_MESSAGES_TRUNCATED_KEY]).toBe(true);
  });

  it("leaves the stored mark behind when messages arrived with the payload", () => {
    const incoming = sanitizeMetadataForPersist({
      entrypoint: "cli",
      messages: cappedMessages,
    });

    const merged = mergeDegradedMetadata({
      stored: { ...stored, usageExtras: { webSearchRequests: 7 } },
      incoming,
      withheldKeys: ["usageExtras"],
    });

    expect(merged?.messages).toHaveLength(100);
    expect(merged?.usageExtras).toEqual({ webSearchRequests: 7 });
    expect(merged).not.toHaveProperty(METADATA_MESSAGES_TRUNCATED_KEY);
  });
});
