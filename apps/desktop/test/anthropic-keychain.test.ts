import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { beforeEach, test } from "vitest";
import {
  ANTHROPIC_KEYCHAIN_SERVICE,
  anthropicKeychainService,
  hasKeychainCredentialCached,
  type KeychainProbeDeps,
  keychainAccountName,
  probeKeychainCredential,
  resetKeychainCredentialCache,
} from "../src/main/cost/anthropic-keychain.js";

function makeProbe(opts: {
  platform?: string;
  account?: string;
  present?: string[];
  throws?: boolean;
  presentOtherAccount?: string[];
}): { deps: KeychainProbeDeps; calls: [string, string][] } {
  const calls: [string, string][] = [];
  const account = opts.account ?? "testuser";
  const present = new Set(opts.present ?? []);
  const presentOtherAccount = new Set(opts.presentOtherAccount ?? []);
  return {
    calls,
    deps: {
      platform: opts.platform ?? "darwin",
      account,
      itemExists: (service: string, lookupAccount: string): boolean => {
        calls.push([service, lookupAccount]);
        if (opts.throws) {
          throw new Error("security: item search failed");
        }
        if (present.has(service) && lookupAccount === account) {
          return true;
        }
        return (
          presentOtherAccount.has(service) && lookupAccount === "someone-else"
        );
      },
    },
  };
}

beforeEach(() => {
  resetKeychainCredentialCache();
});

test("keychainAccountName prefers $USER, then the OS username", () => {
  assert.equal(keychainAccountName({ USER: "marisol" }, "fallback"), "marisol");
  assert.equal(keychainAccountName({}, "os-user"), "os-user");
});

test("keychainAccountName falls back when the name is missing or unusable", () => {
  assert.equal(keychainAccountName({}, null), "claude-code-user");
  assert.equal(keychainAccountName({ USER: "" }, null), "claude-code-user");
  for (const bad of ["has space", "sneaky;rm -rf /", 'quote"name', "a/b"]) {
    assert.equal(
      keychainAccountName({ USER: bad }, null),
      "claude-code-user",
      bad
    );
  }
  for (const ok of ["marisolashgrove", "user_1", "a-b", "CAPS"]) {
    assert.equal(keychainAccountName({ USER: ok }, null), ok, ok);
  }
});

test("anthropicKeychainService returns the unsuffixed name for the default profile", () => {
  assert.equal(anthropicKeychainService(null), ANTHROPIC_KEYCHAIN_SERVICE);
  assert.equal(ANTHROPIC_KEYCHAIN_SERVICE, "Claude Code-credentials");
});

test("a relocated profile gets the default name plus an 8-char config-dir hash", () => {
  const configDir = "/relocated/claude";
  const expected = createHash("sha256")
    .update(configDir)
    .digest("hex")
    .slice(0, 8);
  assert.equal(
    anthropicKeychainService(configDir),
    `${ANTHROPIC_KEYCHAIN_SERVICE}-${expected}`
  );
});

test("distinct relocated profiles never collapse onto the same service", () => {
  const a = anthropicKeychainService("/relocated/a");
  const b = anthropicKeychainService("/relocated/b");
  assert.notEqual(a, b);
  assert.notEqual(a, ANTHROPIC_KEYCHAIN_SERVICE);
  assert.notEqual(b, ANTHROPIC_KEYCHAIN_SERVICE);
  assert.equal(anthropicKeychainService("/relocated/a"), a);
});

test("probeKeychainCredential finds a present item on macOS", () => {
  const { deps, calls } = makeProbe({
    present: [ANTHROPIC_KEYCHAIN_SERVICE],
    account: "marisol",
  });
  assert.equal(probeKeychainCredential(ANTHROPIC_KEYCHAIN_SERVICE, deps), true);
  assert.deepEqual(calls, [[ANTHROPIC_KEYCHAIN_SERVICE, "marisol"]]);
});

test("probeKeychainCredential returns false when the item is absent", () => {
  const { deps, calls } = makeProbe({ present: [] });
  assert.equal(
    probeKeychainCredential(ANTHROPIC_KEYCHAIN_SERVICE, deps),
    false
  );
  assert.deepEqual(calls, [[ANTHROPIC_KEYCHAIN_SERVICE, "testuser"]]);
});

test("another account's credential never classifies this session", () => {
  const { deps, calls } = makeProbe({
    account: "electron-user",
    present: [],
    presentOtherAccount: [ANTHROPIC_KEYCHAIN_SERVICE],
  });
  assert.equal(
    probeKeychainCredential(ANTHROPIC_KEYCHAIN_SERVICE, deps),
    false
  );
  assert.deepEqual(calls, [[ANTHROPIC_KEYCHAIN_SERVICE, "electron-user"]]);
});

test("the lookup pins the exact service name as well as the account", () => {
  const { deps } = makeProbe({ present: ["Some Other App-credentials"] });
  assert.equal(
    probeKeychainCredential(ANTHROPIC_KEYCHAIN_SERVICE, deps),
    false
  );
});

test("probeKeychainCredential issues at most one lookup per probe", () => {
  for (const present of [[ANTHROPIC_KEYCHAIN_SERVICE], []]) {
    const { deps, calls } = makeProbe({ present });
    probeKeychainCredential(ANTHROPIC_KEYCHAIN_SERVICE, deps);
    assert.equal(calls.length, 1, `one lookup (present=${present.length})`);
  }
});

test("probeKeychainCredential never runs off macOS", () => {
  for (const platform of ["linux", "win32", "freebsd"]) {
    const { deps, calls } = makeProbe({
      platform,
      present: [ANTHROPIC_KEYCHAIN_SERVICE],
    });
    assert.equal(
      probeKeychainCredential(ANTHROPIC_KEYCHAIN_SERVICE, deps),
      false,
      platform
    );
    assert.equal(calls.length, 0, `no subprocess attempted on ${platform}`);
  }
});

test("probeKeychainCredential degrades to false when the lookup throws", () => {
  const { deps } = makeProbe({ throws: true });
  assert.equal(
    probeKeychainCredential(ANTHROPIC_KEYCHAIN_SERVICE, deps),
    false
  );
});

test("hasKeychainCredentialCached probes once and serves the memo within the TTL", () => {
  const { deps, calls } = makeProbe({ present: [ANTHROPIC_KEYCHAIN_SERVICE] });
  const start = 1_000_000;
  for (let i = 0; i < 500; i++) {
    assert.equal(
      hasKeychainCredentialCached(ANTHROPIC_KEYCHAIN_SERVICE, start + i, deps),
      true
    );
  }
  assert.equal(calls.length, 1, "500 detections must collapse to one probe");
});

test("an ABSENT answer re-probes after the short TTL so a fresh login heals", () => {
  const { deps, calls } = makeProbe({ present: [] });
  const start = 2_000_000;
  assert.equal(
    hasKeychainCredentialCached(ANTHROPIC_KEYCHAIN_SERVICE, start, deps),
    false
  );
  assert.equal(
    hasKeychainCredentialCached(
      ANTHROPIC_KEYCHAIN_SERVICE,
      start + 59_999,
      deps
    ),
    false
  );
  assert.equal(calls.length, 1, "still inside the absent TTL");

  const loggedIn = makeProbe({ present: [ANTHROPIC_KEYCHAIN_SERVICE] });
  assert.equal(
    hasKeychainCredentialCached(
      ANTHROPIC_KEYCHAIN_SERVICE,
      start + 60_001,
      loggedIn.deps
    ),
    true
  );
  assert.equal(loggedIn.calls.length, 1, "absent TTL expiry forces a re-probe");
});

test("a PRESENT answer is held far longer than an absent one", () => {
  const { deps, calls } = makeProbe({ present: [ANTHROPIC_KEYCHAIN_SERVICE] });
  const start = 5_000_000;
  assert.equal(
    hasKeychainCredentialCached(ANTHROPIC_KEYCHAIN_SERVICE, start, deps),
    true
  );
  assert.equal(
    hasKeychainCredentialCached(
      ANTHROPIC_KEYCHAIN_SERVICE,
      start + 9 * 60_000,
      deps
    ),
    true
  );
  assert.equal(calls.length, 1, "present answer survives past the absent TTL");

  assert.equal(
    hasKeychainCredentialCached(
      ANTHROPIC_KEYCHAIN_SERVICE,
      start + 10 * 60_000 + 1,
      deps
    ),
    true
  );
  assert.equal(calls.length, 2, "present TTL still expires eventually");
});

test("hasKeychainCredentialCached keeps distinct services on distinct memo slots", () => {
  const { deps, calls } = makeProbe({ present: [ANTHROPIC_KEYCHAIN_SERVICE] });
  const now = 3_000_000;
  assert.equal(
    hasKeychainCredentialCached(ANTHROPIC_KEYCHAIN_SERVICE, now, deps),
    true
  );
  assert.equal(
    hasKeychainCredentialCached("Other-credentials", now, deps),
    false
  );
  assert.equal(calls.length, 2);
  assert.equal(
    hasKeychainCredentialCached(ANTHROPIC_KEYCHAIN_SERVICE, now, deps),
    true
  );
  assert.equal(
    hasKeychainCredentialCached("Other-credentials", now, deps),
    false
  );
  assert.equal(calls.length, 2, "no additional probes");
});

test("the memo stays bounded no matter how many services are probed", () => {
  const { deps } = makeProbe({ present: [] });
  const now = 4_000_000;
  for (let i = 0; i < 200; i++) {
    hasKeychainCredentialCached(`service-${i}`, now, deps);
  }
  const { deps: recheck, calls } = makeProbe({ present: [] });
  hasKeychainCredentialCached("service-0", now, recheck);
  assert.equal(
    calls.length,
    1,
    "evicted entry was re-probed, so it was dropped"
  );
});
