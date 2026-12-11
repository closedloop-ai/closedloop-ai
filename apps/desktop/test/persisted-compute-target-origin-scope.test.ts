import assert from "node:assert/strict";
import { test } from "vitest";
import {
  createSessionSyncIdentityAdapter,
  type PersistedComputeTarget,
} from "../src/main/agent-sync/retained-compute-target-identity.js";
import { sanitizeSavedConfig } from "../src/main/settings/saved-config.js";
import type { SignedInUserIdentity } from "../src/main/util/user-identity.js";
import { CloudSocketState } from "../src/shared/cloud-socket-error.js";
import {
  DesktopAuthStatus,
  type SavedConfig,
} from "../src/shared/contracts.js";
import { normalizeEnvironmentKey } from "../src/shared/environment-key.js";

const TARGET = "iss9003-compute-target";
const LIVE_TARGET = "iss9003-live-target";
const ORIGIN_A = "https://api.origin-a.test";
const ORIGIN_B = "https://api.origin-b.test";
const ACCOUNT: SignedInUserIdentity = {
  userId: "user-1",
  organizationId: "org-1",
};

type State = { apiOrigin: string; onlineTargetId: string | null };

function adapterOver(state: State) {
  return createSessionSyncIdentityAdapter({
    getIdentity: () => ACCOUNT,
    getAuthStatus: () => DesktopAuthStatus.Authenticated,
    getApiOrigin: () => state.apiOrigin,
    getCloudStatus: () =>
      state.onlineTargetId
        ? { state: CloudSocketState.Online, targetId: state.onlineTargetId }
        : { state: CloudSocketState.Idle },
  });
}

function restartedOn(
  apiOrigin: string,
  saved: PersistedComputeTarget | null
): string | null {
  return adapterOver({
    apiOrigin,
    onlineTargetId: null,
  }).cloudReadComputeTargetId(saved);
}

function helloOn(
  apiOrigin: string,
  online: { targetId: string; mintingApiOrigin?: string }
): PersistedComputeTarget {
  return adapterOver({ apiOrigin, onlineTargetId: online.targetId }).remember(
    online
  );
}

function savedProfile(pair: Record<string, unknown>): SavedConfig {
  return {
    id: "profile-1",
    name: "Profile 1",
    apiOrigin: ORIGIN_A,
    webAppOrigin: ORIGIN_A,
    ...pair,
  } as unknown as SavedConfig;
}

test("ISS-9003: a persisted id minted under origin A is never presented to origin B", () => {
  const saved = helloOn(ORIGIN_A, { targetId: TARGET });

  assert.equal(
    restartedOn(ORIGIN_B, saved),
    null,
    "the saved id belongs to origin A and origin B must not be handed it"
  );
  assert.equal(
    restartedOn(ORIGIN_A, saved),
    TARGET,
    "and the origin that minted it must still get it back"
  );
});

test("ISS-9003: the stamp is the environment KEY, so a respelled origin is not a mismatch", () => {
  const saved = helloOn("https://API.Origin-A.test/", { targetId: TARGET });

  assert.equal(restartedOn(ORIGIN_A, saved), TARGET);
  assert.equal(restartedOn(ORIGIN_B, saved), null);

  assert.equal(
    restartedOn(ORIGIN_A, {
      lastComputeTargetId: TARGET,
      lastComputeTargetEnvironmentKey: "https://API.Origin-A.test/",
    }),
    TARGET
  );
});

test("ISS-9003: an ack that states its minting origin outranks the origin we posted to", () => {
  const saved = helloOn(ORIGIN_B, {
    targetId: TARGET,
    mintingApiOrigin: ORIGIN_A,
  });

  assert.equal(restartedOn(ORIGIN_B, saved), null);
  assert.equal(restartedOn(ORIGIN_A, saved), TARGET);
});

test("ISS-9003: a saved config predating the field is refused, and one hello restores it", () => {
  const legacy: PersistedComputeTarget = { lastComputeTargetId: TARGET };
  assert.equal(
    restartedOn(ORIGIN_A, legacy),
    null,
    "an id with no recorded minting origin proves nothing about this one"
  );
  assert.equal(
    restartedOn(ORIGIN_A, {
      lastComputeTargetId: TARGET,
      lastComputeTargetEnvironmentKey: null,
    }),
    null,
    "and an explicit null key is the same answer as a missing one"
  );

  const stamped = helloOn(ORIGIN_A, { targetId: TARGET });
  assert.equal(stamped.lastComputeTargetId, TARGET);
  assert.equal(restartedOn(ORIGIN_A, stamped), TARGET);
});

test("ISS-9003: a saved pair with a non-string half never reaches the fallback", () => {
  assert.equal(
    normalizeEnvironmentKey([ORIGIN_A] as unknown as string),
    ORIGIN_A,
    "an array stamp stringifies through new URL() into a nameable key"
  );

  assert.equal(
    restartedOn(
      ORIGIN_A,
      sanitizeSavedConfig(
        savedProfile({
          lastComputeTargetId: TARGET,
          lastComputeTargetEnvironmentKey: [ORIGIN_A],
        })
      )
    ),
    null,
    "so the load boundary voids the pair and the unstamped rule refuses it"
  );
  assert.equal(
    restartedOn(
      ORIGIN_A,
      sanitizeSavedConfig(
        savedProfile({
          lastComputeTargetId: [TARGET],
          lastComputeTargetEnvironmentKey: ORIGIN_A,
        })
      )
    ),
    null,
    "and a non-string id is never handed back to sync as one"
  );

  assert.equal(
    restartedOn(
      ORIGIN_A,
      sanitizeSavedConfig(
        savedProfile({
          lastComputeTargetId: TARGET,
          lastComputeTargetEnvironmentKey: ORIGIN_A,
        })
      )
    ),
    TARGET
  );
});

test("ISS-9003: the live hello-derived target still wins over any saved pair", () => {
  const foreign = helloOn(ORIGIN_A, { targetId: TARGET });
  const live = adapterOver({
    apiOrigin: ORIGIN_B,
    onlineTargetId: LIVE_TARGET,
  });

  assert.equal(live.cloudReadComputeTargetId(foreign), LIVE_TARGET);
  assert.equal(live.cloudReadComputeTargetId(null), LIVE_TARGET);
});

test("ISS-9003: nothing saved resolves null rather than throwing", () => {
  assert.equal(restartedOn(ORIGIN_A, null), null);
  assert.equal(
    restartedOn(ORIGIN_A, {
      lastComputeTargetId: null,
      lastComputeTargetEnvironmentKey: ORIGIN_A,
    }),
    null
  );
});
