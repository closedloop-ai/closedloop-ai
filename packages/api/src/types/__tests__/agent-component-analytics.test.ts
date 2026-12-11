import { describe, expect, it } from "vitest";
import {
  decodeComponentHashKey,
  decodeComponentSlug,
  decodeFingerprintIdentityKey,
  encodeComponentSlug,
  fingerprintIdentityKey,
  normalizeComponentKey,
  routableComponentHashKey,
} from "../agent-component-analytics";

describe("normalizeComponentKey", () => {
  it("prefers componentKey, lowercases and trims", () => {
    expect(normalizeComponentKey("  MyKey  ")).toBe("mykey");
  });

  it("falls back to name when componentKey is null/undefined", () => {
    expect(normalizeComponentKey(null, "  DisplayName ")).toBe("displayname");
    expect(normalizeComponentKey(undefined, "Other")).toBe("other");
  });

  it("returns an empty string when both are nullish", () => {
    expect(normalizeComponentKey(null, null)).toBe("");
    expect(normalizeComponentKey(undefined)).toBe("");
  });
});

describe("encodeComponentSlug", () => {
  it("encodes kind and normalized key joined by the :: separator", () => {
    expect(encodeComponentSlug("subagent", "  Reviewer  ")).toBe(
      "subagent::reviewer"
    );
  });

  it("uses the name fallback for the key half", () => {
    expect(encodeComponentSlug("command", null, "Deploy")).toBe(
      "command::deploy"
    );
  });

  it("preserves the kind verbatim while normalizing only the key", () => {
    expect(encodeComponentSlug("MCP", "Server", null)).toBe("MCP::server");
  });
});

describe("decodeComponentSlug", () => {
  it("splits on the first `::` separator", () => {
    expect(decodeComponentSlug("skill::my-skill")).toEqual({
      kind: "skill",
      key: "my-skill",
    });
  });

  it("keeps `::` occurrences inside the key intact", () => {
    expect(decodeComponentSlug("plugin::a::b")).toEqual({
      kind: "plugin",
      key: "a::b",
    });
  });

  it("returns null for a slug with no separator", () => {
    expect(decodeComponentSlug("no-separator")).toBeNull();
  });

  it("round-trips with encodeComponentSlug", () => {
    const slug = encodeComponentSlug("hook", "  PreCommit  ");
    expect(slug).toBe("hook::precommit");
    expect(decodeComponentSlug(slug)).toEqual({
      kind: "hook",
      key: "precommit",
    });
  });
});

describe("encodeComponentSlug — consolidated cloud-consumer call shapes", () => {
  it("is idempotent for already-normalized keys (callers pass normKey)", () => {
    const normKey = normalizeComponentKey("  Reviewer  ");
    expect(normKey).toBe("reviewer");
    expect(encodeComponentSlug("subagent", normKey, "Reviewer")).toBe(
      encodeComponentSlug("subagent", "  Reviewer  ", "Reviewer")
    );
  });

  it("matches the removed orgIdentitySlug output across a (kind, key) matrix", () => {
    const legacy = (
      kind: string,
      key: string | null,
      name: string | null
    ): string => `${kind}::${(key ?? name ?? "").toLowerCase().trim()}`;
    const cases: [string, string | null, string | null][] = [
      ["subagent", "  General-Purpose  ", "General Purpose"],
      ["command", null, "Deploy"],
      ["skill", "MyKey", null],
      ["MCP", null, null],
      ["hook", "a::b", "ignored"],
    ];
    for (const [kind, key, name] of cases) {
      expect(encodeComponentSlug(kind, key, name)).toBe(
        legacy(kind, key, name)
      );
    }
  });

  it("orphan-usage path (null name arg) still normalizes the key", () => {
    expect(encodeComponentSlug("command", "Build", null)).toBe(
      "command::build"
    );
  });
});

describe("routableComponentHashKey — content-hash identity (FEA-4335)", () => {
  const hashDeployA = "a".repeat(64);
  const hashDeployB = "b".repeat(64);

  it("gives two same-named components with DIFFERENT content bytes DISTINCT keys", () => {
    const nameSlug = encodeComponentSlug("skill", "deploy", null);
    const keyA = routableComponentHashKey("skill", hashDeployA, "deploy", null);
    const keyB = routableComponentHashKey("skill", hashDeployB, "deploy", null);

    expect(keyA).not.toBe(keyB);
    expect(keyA).not.toBe(nameSlug);
    expect(keyB).not.toBe(nameSlug);
    expect(keyA).toBe(`skill::${hashDeployA}`);
    expect(keyB).toBe(`skill::${hashDeployB}`);
  });

  it("gives two byte-identical installs (different name AND path) the SAME key", () => {
    const atUserDir = routableComponentHashKey(
      "agent",
      hashDeployA,
      "testing_agent",
      "Testing Agent (user)"
    );
    const atPluginDir = routableComponentHashKey(
      "agent",
      hashDeployA,
      "gstack-testing-agent",
      "GStack Testing Agent (plugin)"
    );

    expect(atUserDir).toBe(atPluginDir);
    expect(atUserDir).toBe(`agent::${hashDeployA}`);
  });

  it("falls back to the name-level slug when the row has no content fingerprint (skew-safe)", () => {
    expect(routableComponentHashKey("skill", null, "Deploy", null)).toBe(
      encodeComponentSlug("skill", "Deploy", null)
    );
    expect(routableComponentHashKey("command", undefined, null, "Build")).toBe(
      encodeComponentSlug("command", null, "Build")
    );
  });

  it("round-trips a content-hash key back to { kind, fingerprint }", () => {
    const key = routableComponentHashKey("skill", hashDeployA, "deploy", null);
    expect(decodeComponentHashKey(key)).toEqual({
      kind: "skill",
      fingerprint: hashDeployA,
      key: null,
    });
  });

  it("decodes a legacy name-level key back to { kind, key } (no fingerprint)", () => {
    const nameSlug = encodeComponentSlug("skill", "Deploy", null);
    expect(decodeComponentHashKey(nameSlug)).toEqual({
      kind: "skill",
      fingerprint: null,
      key: "deploy",
    });
  });

  it("returns null for a key with no `::` separator", () => {
    expect(decodeComponentHashKey("not-a-key")).toBeNull();
  });

  it("treats a short-hex NAME as a name, not a mis-read fingerprint", () => {
    const shortHexSlug = encodeComponentSlug("skill", "deadbeef", null);
    expect(decodeComponentHashKey(shortHexSlug)).toEqual({
      kind: "skill",
      fingerprint: null,
      key: "deadbeef",
    });
    const almost = encodeComponentSlug("skill", "c".repeat(63), null);
    expect(decodeComponentHashKey(almost)?.fingerprint).toBeNull();
    expect(decodeComponentHashKey(almost)?.key).toBe("c".repeat(63));
  });
});

describe("decodeFingerprintIdentityKey (ISS-10815)", () => {
  it("round-trips the name-qualified id the list emits", () => {
    const hash = "b".repeat(64);
    const id = fingerprintIdentityKey(
      encodeComponentSlug("skill", "portfolio-rebalance", null),
      hash
    );
    expect(id).toBe(`skill::portfolio-rebalance@${hash}`);
    expect(decodeFingerprintIdentityKey(id)).toEqual({
      kind: "skill",
      key: "portfolio-rebalance",
      fingerprint: hash,
    });
  });

  it("rejects a BARE content-hash key, so that spelling keeps its own decoder", () => {
    expect(decodeFingerprintIdentityKey(`skill::${"b".repeat(64)}`)).toBeNull();
  });

  it("rejects a legacy name that merely contains an `@`", () => {
    const nameSlug = encodeComponentSlug("mcp_tool", "notify@slack", null);
    expect(fingerprintIdentityKey(nameSlug, null)).toBe(nameSlug);
    expect(decodeFingerprintIdentityKey(nameSlug)).toBeNull();
    expect(decodeComponentHashKey(nameSlug)?.key).toBe("notify@slack");
  });

  it("rejects a trailing segment that is not a full 64-hex fingerprint", () => {
    expect(decodeFingerprintIdentityKey("skill::deploy@deadbeef")).toBeNull();
    expect(
      decodeFingerprintIdentityKey(`skill::deploy@${"c".repeat(63)}`)
    ).toBeNull();
    expect(
      decodeFingerprintIdentityKey(`skill::deploy@${"C".repeat(64)}`)
    ).toBeNull();
  });

  it("rejects an empty name and a key with no `::`", () => {
    expect(
      decodeFingerprintIdentityKey(`skill::@${"b".repeat(64)}`)
    ).toBeNull();
    expect(decodeFingerprintIdentityKey(`deploy@${"b".repeat(64)}`)).toBeNull();
  });

  it("keeps the LAST `@` as the separator so a name containing one survives", () => {
    const hash = "b".repeat(64);
    expect(
      decodeFingerprintIdentityKey(`mcp_tool::notify@slack@${hash}`)
    ).toEqual({ kind: "mcp_tool", key: "notify@slack", fingerprint: hash });
  });
});
