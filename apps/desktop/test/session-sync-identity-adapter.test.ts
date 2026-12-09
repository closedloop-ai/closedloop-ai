import assert from "node:assert/strict";
import type { CallExpression, Node, SourceFile } from "typescript6";
import {
  forEachChild,
  isCallExpression,
  isIdentifier,
  isMethodDeclaration,
  isPropertyAccessExpression,
  isPropertyAssignment,
  SyntaxKind,
} from "typescript6";
import { test } from "vitest";
import { AgentSessionSyncService } from "../src/main/agent-sync/agent-session-sync-service.js";
import { buildAgentSessionSyncSourceKey } from "../src/main/agent-sync/agent-session-sync-source.js";
import {
  createRetainedComputeTargetIdentity,
  createSessionSyncIdentityAdapter,
} from "../src/main/agent-sync/retained-compute-target-identity.js";
import { DesktopAgentSessionsAckReason } from "../src/main/cloud/cloud-protocol.js";
import { buildSharedAgentSessionsListOptions } from "../src/main/dashboard/rebuild-sync-compute-target.js";
import { getSharedAgentSessions } from "../src/main/session/shared-agent-sessions-api.js";
import type { SignedInUserIdentity } from "../src/main/util/user-identity.js";
import { CloudSocketState } from "../src/shared/cloud-socket-error.js";
import { DesktopAuthStatus } from "../src/shared/contracts.js";
import { pumpSyncDrainTurn } from "./agent-session-sync-service-fixtures.js";
import { FakeSyncSource, makeSyncedSession } from "./fake-sync-source.js";
import { adoptedFromRegistration } from "./helpers/registration-adoption.js";
import {
  createFakeSource,
  cursor,
  session,
} from "./shared-agent-sessions-test-helpers.js";
import {
  parseAppModule,
  parseSyncLaneDepsModule,
} from "./support/app-module-ast.js";

const TARGET = "iss8691-compute-target";
const OTHER_TARGET = "iss8691-other-target";
const ORIGIN_A = "https://api.origin-a.test";
const ORIGIN_B = "https://api.origin-b.test";
const ACCOUNT: SignedInUserIdentity = {
  userId: "user-1",
  organizationId: "org-1",
};
const SAME_USER_OTHER_ORG: SignedInUserIdentity = {
  userId: "user-1",
  organizationId: "org-2",
};
const OTHER_ACCOUNT: SignedInUserIdentity = {
  userId: "user-2",
  organizationId: "org-2",
};

const DRAIN_TURNS = 200;

type MutableState = {
  identity: SignedInUserIdentity | null;
  authStatus: DesktopAuthStatus;
  apiOrigin: string;
  onlineTargetId: string | null;
};

function adapterOver(state: MutableState) {
  return createSessionSyncIdentityAdapter({
    getIdentity: () => state.identity,
    getAuthStatus: () => state.authStatus,
    getApiOrigin: () => state.apiOrigin,
    getCloudStatus: () =>
      state.onlineTargetId
        ? { state: CloudSocketState.Online, targetId: state.onlineTargetId }
        : { state: CloudSocketState.Idle },
  });
}

function signedInState(): MutableState {
  return {
    identity: ACCOUNT,
    authStatus: DesktopAuthStatus.Authenticated,
    apiOrigin: ORIGIN_A,
    onlineTargetId: TARGET,
  };
}

test("the live hello-derived target always wins over a retained one", () => {
  const retained = createRetainedComputeTargetIdentity();
  retained.remember(ACCOUNT, ORIGIN_A, OTHER_TARGET);
  assert.equal(retained.resolve(ACCOUNT, ORIGIN_A, TARGET), TARGET);
});

test("a retained target survives the socket drop for the same account", () => {
  const state = signedInState();
  const adapter = adapterOver(state);

  adapter.remember({ targetId: TARGET });
  state.onlineTargetId = null;

  assert.equal(adapter.computeTargetId(), TARGET);
  assert.equal(adapter.isHttpReady(), true);
});

test("a retained target never outlives the account that owned it", () => {
  const state = signedInState();
  const adapter = adapterOver(state);
  adapter.remember({ targetId: TARGET });
  state.onlineTargetId = null;

  for (const [label, identity] of [
    ["a different user", OTHER_ACCOUNT],
    ["the same user in another org", SAME_USER_OTHER_ORG],
    ["signed out", null],
  ] as const) {
    state.identity = identity;
    assert.equal(
      adapter.computeTargetId(),
      null,
      `must not write under the previous account's target after ${label}`
    );
    assert.equal(adapter.isHttpReady(), false, `lane must be shut: ${label}`);
  }
});

test("ISS-8691 (davetho, #6351): an account switch never rides the previous account's LIVE target", () => {
  const state = signedInState();
  const adapter = adapterOver(state);
  assert.equal(adapter.computeTargetId(), TARGET);

  for (const [label, identity] of [
    ["a different user", OTHER_ACCOUNT],
    ["the same user in another org", SAME_USER_OTHER_ORG],
  ] as const) {
    state.identity = identity;
    assert.equal(
      adapter.computeTargetId(),
      null,
      `must not name the previous account's live target after ${label}`
    );
    assert.equal(
      adapter.isHttpReady(),
      false,
      `the lane must be shut rather than earn a target_not_owned deferral per batch: ${label}`
    );
  }
});

test("ISS-8691 (davetho, #6351): a hello that landed before sign-in is adopted at auth and survives the next drop", () => {
  const state: MutableState = {
    identity: null,
    authStatus: DesktopAuthStatus.SignedOut,
    apiOrigin: ORIGIN_A,
    onlineTargetId: TARGET,
  };
  const adapter = adapterOver(state);
  adapter.remember({ targetId: TARGET });

  state.identity = ACCOUNT;
  state.authStatus = DesktopAuthStatus.Authenticated;
  assert.equal(adapter.computeTargetId(), TARGET);

  state.onlineTargetId = null;
  assert.equal(
    adapter.computeTargetId(),
    TARGET,
    "a connection that was never bound must not dark the lane on its first drop"
  );
  assert.equal(adapter.isHttpReady(), true);
});

test("forget() drops the retained target, and an unattributable one is never handed out", () => {
  const state = signedInState();
  const adapter = adapterOver(state);

  adapter.remember({ targetId: TARGET });
  state.onlineTargetId = null;
  adapter.forget();
  assert.equal(adapter.computeTargetId(), null, "forget() must clear it");

  state.identity = null;
  adapter.remember({ targetId: OTHER_TARGET });
  state.identity = ACCOUNT;
  assert.equal(adapter.computeTargetId(), null);
});

test("ISS-8691: a signed-out re-hello must not ERASE the account a target is bound to", () => {
  const state = signedInState();
  const adapter = adapterOver(state);
  adapter.remember({ targetId: TARGET });

  state.identity = null;
  adapter.remember({ targetId: TARGET });

  state.identity = OTHER_ACCOUNT;
  assert.equal(
    adapter.computeTargetId(),
    null,
    "the previous account's target must still be refused after a signed-out re-hello"
  );
  assert.equal(adapter.isHttpReady(), false);

  state.identity = ACCOUNT;
  state.onlineTargetId = null;
  assert.equal(adapter.computeTargetId(), TARGET);
});

test("readiness still requires a live session, retained target or not", () => {
  const state = signedInState();
  const adapter = adapterOver(state);
  adapter.remember({ targetId: TARGET });
  state.onlineTargetId = null;

  for (const authStatus of [
    DesktopAuthStatus.SignedOut,
    DesktopAuthStatus.Loading,
    DesktopAuthStatus.RefreshFailed,
  ]) {
    state.authStatus = authStatus;
    assert.equal(
      adapter.isHttpReady(),
      false,
      `${authStatus} must not enable the lane`
    );
  }
});

async function drainWith(options: {
  isHttpReady: () => boolean;
  getSyncComputeTargetId: () => string | null;
}): Promise<string[]> {
  const source = new FakeSyncSource([
    makeSyncedSession("iss8691-session", "2026-08-31T13:00:00.000Z"),
  ]);
  const sentUnder: string[] = [];
  const service = new AgentSessionSyncService({
    isHttpReady: options.isHttpReady,
    getSource: () => source,
    getSyncComputeTargetId: options.getSyncComputeTargetId,
    sendBatch: () => {
      const computeTargetId = options.getSyncComputeTargetId();
      if (!computeTargetId) {
        return Promise.resolve({
          accepted: false as const,
          reason: DesktopAgentSessionsAckReason.TransportUnavailable,
        });
      }
      sentUnder.push(computeTargetId);
      return Promise.resolve({ accepted: true as const });
    },
  });
  service.start();
  for (let turn = 0; turn < DRAIN_TURNS && sentUnder.length === 0; turn++) {
    await pumpSyncDrainTurn();
  }
  service.stop();
  return sentUnder;
}

test("ISS-8691: the lane sends while the socket is offline, under the retained target", async () => {
  const state = signedInState();
  const adapter = adapterOver(state);
  adapter.remember({ targetId: TARGET });
  state.onlineTargetId = null;

  const sentUnder = await drainWith({
    isHttpReady: () => adapter.isHttpReady(),
    getSyncComputeTargetId: () => adapter.computeTargetId(),
  });

  assert.ok(
    sentUnder.length > 0,
    "a queued session must reach the cloud while the socket is reconnecting"
  );

  const strictOnline = await drainWith({
    isHttpReady: () => state.onlineTargetId !== null,
    getSyncComputeTargetId: () => state.onlineTargetId,
  });
  assert.equal(
    strictOnline.length,
    0,
    "strict-online readiness must be what this fix removes"
  );
});

test("ISS-8691: an account switch while offline stops the lane rather than sending under the old target", async () => {
  const state = signedInState();
  const adapter = adapterOver(state);
  adapter.remember({ targetId: TARGET });
  state.onlineTargetId = null;
  state.identity = OTHER_ACCOUNT;

  const sentUnder = await drainWith({
    isHttpReady: () => adapter.isHttpReady(),
    getSyncComputeTargetId: () => adapter.computeTargetId(),
  });

  assert.deepEqual(
    sentUnder,
    [],
    "a retained target must never carry one account's sessions under another"
  );
});

async function listUnder(getSyncComputeTargetId: () => string | null): Promise<{
  outboxSourceKey: string | null;
  stateOf: (id: string) => string | undefined;
}> {
  const source = createFakeSource({
    cursorRows: [cursor("acked-session"), cursor("queued-session")],
    sessions: {
      "acked-session": session({ id: "acked-session" }),
      "queued-session": session({ id: "queued-session" }),
    },
    pendingOutboxIds: ["queued-session"],
  });
  const response = await getSharedAgentSessions(
    source,
    { quality: "all" },
    buildSharedAgentSessionsListOptions({}, { getSyncComputeTargetId })
  );
  const byId = new Map(response.items.map((item) => [item.id, item]));
  return {
    outboxSourceKey:
      source.calls.find((call) => call.kind === "loadPendingOutboxIds")
        ?.sourceKey ?? null,
    stateOf: (id) => byId.get(id)?.cloudSyncState,
  };
}

test("ISS-8691: a batch queued under the retained target reads back as `pending`, not `synced`", async () => {
  const state = signedInState();
  const adapter = adapterOver(state);
  adapter.remember({ targetId: TARGET });
  state.onlineTargetId = null;

  const retained = await listUnder(() => adapter.computeTargetId());
  assert.equal(
    retained.outboxSourceKey,
    buildAgentSessionSyncSourceKey(TARGET),
    "the list must read the outbox under the key the lane is enqueuing under"
  );
  assert.equal(retained.stateOf("queued-session"), "pending");
  assert.equal(retained.stateOf("acked-session"), "synced");

  const strictOnline = await listUnder(() => state.onlineTargetId);
  assert.equal(
    strictOnline.outboxSourceKey,
    null,
    "the strict-online read must be the one that never consults the outbox"
  );
  assert.equal(
    strictOnline.stateOf("queued-session"),
    undefined,
    "an unconsulted outbox must claim nothing about a row it never read"
  );
  assert.equal(
    strictOnline.stateOf("acked-session"),
    undefined,
    "and it must not claim `synced` for the acked row either — it read neither"
  );
});

const SYNC_TARGET_DEP = "getSyncComputeTargetId";

const SYNC_TARGET_WIRING_SITES = [
  {
    label: "app.ts (dashboard bootstrap)",
    parse: parseAppModule,
    accessor: "this.sessionSyncIdentity.computeTargetId",
  },
  {
    label: "desktop-sync-lane-deps.ts (sync lanes)",
    parse: parseSyncLaneDepsModule,
    accessor: "sessionSyncIdentity.computeTargetId",
  },
] as const;

test("ISS-8691 (whitlockk, #6351): every `getSyncComputeTargetId` wiring reaches the retained-aware accessor", () => {
  for (const site of SYNC_TARGET_WIRING_SITES) {
    const wirings = wiringsOf(site.parse(), SYNC_TARGET_DEP);
    assert.ok(
      wirings.length >= 1,
      `expected a ${SYNC_TARGET_DEP} wiring in ${site.label}, found ${wirings.length}`
    );
    for (const accessor of wirings) {
      assert.equal(
        accessor,
        site.accessor,
        "a second derivation of the sync compute target lets the read and write sides disagree"
      );
    }
  }
});

function callsIn(node: Node): CallExpression[] {
  const calls: CallExpression[] = [];
  const visit = (child: Node): void => {
    if (isCallExpression(child)) {
      calls.push(child);
    }
    forEachChild(child, visit);
  };
  visit(node);
  return calls;
}

function dottedName(node: Node): string | null {
  if (node.kind === SyntaxKind.ThisKeyword) {
    return "this";
  }
  if (isIdentifier(node)) {
    return node.text;
  }
  if (isPropertyAccessExpression(node)) {
    const receiver = dottedName(node.expression);
    return receiver ? `${receiver}.${node.name.text}` : null;
  }
  return null;
}

function wiringsOf(root: Node, depName: string): string[] {
  const accessors: string[] = [];
  const visit = (node: Node): void => {
    if (
      isPropertyAssignment(node) &&
      isIdentifier(node.name) &&
      node.name.text === depName
    ) {
      const [call] = callsIn(node.initializer);
      accessors.push(
        (call && dottedName(call.expression)) ?? "<not a plain delegation>"
      );
    }
    forEachChild(node, visit);
  };
  forEachChild(root, visit);
  return accessors;
}

test("ISS-8702: an id minted under origin A is never presented to origin B", () => {
  const state = signedInState();
  const adapter = adapterOver(state);
  adapter.remember({ targetId: TARGET });
  assert.equal(
    adapter.computeTargetId(),
    TARGET,
    "the ordinary same-origin read"
  );

  state.apiOrigin = ORIGIN_B;
  assert.equal(
    adapter.computeTargetId(),
    null,
    "the stale live status still names origin A's target, and must not be offered to origin B"
  );
  assert.equal(adapter.isHttpReady(), false);

  state.onlineTargetId = null;
  assert.equal(adapter.computeTargetId(), null);
  assert.equal(adapter.isHttpReady(), false);
});

test("ISS-8702: an origin change invalidates the retained id AND resolves a target against the new origin", async () => {
  const state = signedInState();
  const adapter = adapterOver(state);
  adapter.remember({ targetId: TARGET });

  state.apiOrigin = ORIGIN_B;
  assert.equal(
    adapter.computeTargetId(),
    null,
    "origin A's id must not survive the switch"
  );

  state.onlineTargetId = OTHER_TARGET;
  adapter.remember({ targetId: OTHER_TARGET });
  assert.equal(adapter.computeTargetId(), OTHER_TARGET);

  state.onlineTargetId = null;
  assert.equal(
    adapter.computeTargetId(),
    OTHER_TARGET,
    "the target registered against the new origin must be retained like any other"
  );
  assert.equal(adapter.isHttpReady(), true);

  const listed = await listUnder(() => adapter.computeTargetId());
  assert.equal(
    listed.outboxSourceKey,
    buildAgentSessionSyncSourceKey(OTHER_TARGET),
    "the list must read the outbox under the target the lane is now enqueuing under"
  );
  assert.equal(listed.stateOf("queued-session"), "pending");
});

test("ISS-8702: the identity-null window keeps the lane alive and still enforces the origin", () => {
  const state: MutableState = {
    identity: null,
    authStatus: DesktopAuthStatus.SignedOut,
    apiOrigin: ORIGIN_A,
    onlineTargetId: TARGET,
  };
  const adapter = adapterOver(state);
  adapter.remember({ targetId: TARGET });

  assert.equal(
    adapter.computeTargetId(),
    TARGET,
    "an uncomputable account half must not dark the lane — this is the id it already sent under"
  );

  state.apiOrigin = ORIGIN_B;
  assert.equal(
    adapter.computeTargetId(),
    null,
    "the origin half needs no identity, so it is enforced in this window too"
  );

  state.apiOrigin = ORIGIN_A;
  state.identity = ACCOUNT;
  state.authStatus = DesktopAuthStatus.Authenticated;
  assert.equal(adapter.computeTargetId(), TARGET);
  state.onlineTargetId = null;
  assert.equal(
    adapter.computeTargetId(),
    TARGET,
    "a connection bound before auth must still be adopted rather than darking the lane"
  );
  assert.equal(adapter.isHttpReady(), true);
});

test("ISS-8702: a different spelling of the same origin is not an environment switch", () => {
  const state = signedInState();
  const adapter = adapterOver(state);
  adapter.remember({ targetId: TARGET });
  state.onlineTargetId = null;

  state.apiOrigin = "HTTPS://API.ORIGIN-A.TEST/";
  assert.equal(adapter.computeTargetId(), TARGET);
  assert.equal(adapter.isHttpReady(), true);
});

test("ISS-8702: an origin that cannot be parsed is unknown, never a match", () => {
  const state = signedInState();
  const adapter = adapterOver(state);
  adapter.remember({ targetId: TARGET });
  state.onlineTargetId = null;

  for (const unparseable of ["", "api.origin-a.test", "://nope"]) {
    state.apiOrigin = unparseable;
    assert.equal(
      adapter.computeTargetId(),
      null,
      `an unnameable environment must not be handed origin A's target: ${JSON.stringify(unparseable)}`
    );
  }

  state.apiOrigin = "";
  adapter.remember({ targetId: OTHER_TARGET });
  state.apiOrigin = ORIGIN_A;
  assert.equal(adapter.computeTargetId(), null);

  state.apiOrigin = "";
  adapter.remember({ targetId: OTHER_TARGET });
  state.apiOrigin = "api.origin-a.test";
  assert.equal(
    adapter.computeTargetId(),
    null,
    "two different unnameable origins are not the same environment"
  );
});

test("ISS-8702 (whitlockk, #6527): a re-ack of the same id is not a registration against the new origin", () => {
  const state = signedInState();
  const adapter = adapterOver(state);
  adapter.remember({ targetId: TARGET });

  state.apiOrigin = ORIGIN_B;
  adapter.remember({ targetId: TARGET });

  assert.equal(
    adapter.computeTargetId(),
    null,
    "a re-acked id must keep the origin that minted it, not take the current one"
  );
  assert.equal(adapter.isHttpReady(), false);

  state.onlineTargetId = null;
  assert.equal(adapter.computeTargetId(), null);

  state.onlineTargetId = OTHER_TARGET;
  adapter.remember({ targetId: OTHER_TARGET });
  state.onlineTargetId = null;
  assert.equal(adapter.computeTargetId(), OTHER_TARGET);
  assert.equal(adapter.isHttpReady(), true);
});

function sessionSyncIdentitySources(sourceFile: SourceFile): Node {
  const construction = callsIn(sourceFile).find(
    (call) => dottedName(call.expression) === "createSessionSyncIdentityAdapter"
  );
  const sources = construction?.arguments[0];
  if (!sources) {
    throw new Error(
      "app.ts must construct the session-sync identity adapter from an explicit sources object"
    );
  }
  return sources;
}

test("ISS-8702: the session-sync identity adapter is wired to the live apiOrigin", () => {
  assert.deepEqual(
    wiringsOf(sessionSyncIdentitySources(parseAppModule()), "getApiOrigin"),
    ["this.settingsStore.getApiOrigin"]
  );
});

test("ISS-9081: an id the ack attributes to origin A is not adopted under origin B", () => {
  const state = signedInState();
  state.apiOrigin = ORIGIN_B;
  state.onlineTargetId = OTHER_TARGET;
  const adapter = adapterOver(state);

  adapter.remember({ targetId: OTHER_TARGET, mintingApiOrigin: ORIGIN_A });

  assert.equal(
    adapter.computeTargetId(),
    null,
    "an id the relay says origin A minted must not be presented to origin B"
  );
  assert.equal(adapter.isHttpReady(), false);

  state.onlineTargetId = null;
  assert.equal(
    adapter.computeTargetId(),
    null,
    "and once the socket settles, where only the retained id is on offer"
  );
});

test("ISS-9081: an ack that states no origin is adopted and stamped exactly as before", () => {
  const state = signedInState();
  state.apiOrigin = ORIGIN_B;
  state.onlineTargetId = OTHER_TARGET;
  const adapter = adapterOver(state);

  adapter.remember({ targetId: OTHER_TARGET });

  state.onlineTargetId = null;
  assert.equal(
    adapter.computeTargetId(),
    OTHER_TARGET,
    "no statement must adopt exactly as it did before the field existed"
  );
  assert.equal(adapter.isHttpReady(), true);

  state.apiOrigin = ORIGIN_A;
  assert.equal(
    adapter.computeTargetId(),
    null,
    "an id stamped with origin B must still be refused to origin A"
  );
  state.apiOrigin = ORIGIN_B;
  assert.equal(adapter.computeTargetId(), OTHER_TARGET);
});

test("ISS-9081: a profile that moves both origins mints a B-owned target and adopts it", () => {
  const state = signedInState();
  const adapter = adapterOver(state);
  adapter.remember({ targetId: TARGET, mintingApiOrigin: ORIGIN_A });
  assert.equal(
    adapter.computeTargetId(),
    TARGET,
    "the ordinary same-origin read"
  );

  state.apiOrigin = ORIGIN_B;
  assert.equal(
    adapter.computeTargetId(),
    null,
    "origin A's id must not survive the switch"
  );

  state.onlineTargetId = OTHER_TARGET;
  adapter.remember({ targetId: OTHER_TARGET, mintingApiOrigin: ORIGIN_B });
  assert.equal(adapter.computeTargetId(), OTHER_TARGET);

  state.onlineTargetId = null;
  assert.equal(
    adapter.computeTargetId(),
    OTHER_TARGET,
    "a target the ack attributes to the origin we are talking to must be retained like any other"
  );
  assert.equal(adapter.isHttpReady(), true);
});

test("ISS-9081: a stated origin that cannot be parsed degrades to absent, never to a refusal", () => {
  const state = signedInState();
  state.apiOrigin = ORIGIN_B;
  state.onlineTargetId = OTHER_TARGET;
  const adapter = adapterOver(state);

  adapter.remember({
    targetId: OTHER_TARGET,
    mintingApiOrigin: "api.origin-a.test",
  });

  state.onlineTargetId = null;
  assert.equal(
    adapter.computeTargetId(),
    OTHER_TARGET,
    "an unusable statement must fall back to today's behaviour, not refuse"
  );
  assert.equal(adapter.isHttpReady(), true);
});

test("ISS-9081: a stated origin supersedes the re-ack heuristic that stood in for it", () => {
  const state = signedInState();
  state.apiOrigin = ORIGIN_B;
  const adapter = adapterOver(state);

  adapter.remember({ targetId: TARGET });
  assert.equal(adapter.computeTargetId(), TARGET);

  adapter.remember({ targetId: TARGET, mintingApiOrigin: ORIGIN_A });
  assert.equal(
    adapter.computeTargetId(),
    null,
    "a re-ack that names its origin corrects the record rather than preserving a guess"
  );
});

test("ISS-9081: the origin a registration was sent to reaches the adoption guard", async () => {
  assert.equal(
    await adoptedFromRegistration(OTHER_TARGET, ORIGIN_A, ORIGIN_B, ACCOUNT),
    null,
    "the registering origin must survive the status hop"
  );
  assert.equal(
    await adoptedFromRegistration(OTHER_TARGET, ORIGIN_B, ORIGIN_B, ACCOUNT),
    OTHER_TARGET,
    "and the very same registration against the profile's origin must still be adopted"
  );
});

test("ISS-9081: a stated origin corrects a stamp the pre-remember adoption already made", () => {
  const state = signedInState();
  state.apiOrigin = ORIGIN_B;
  state.onlineTargetId = OTHER_TARGET;
  const adapter = adapterOver(state);

  assert.equal(
    adapter.computeTargetId(),
    OTHER_TARGET,
    "the pre-remember read adopts the live id under the current origin"
  );

  adapter.remember({ targetId: OTHER_TARGET, mintingApiOrigin: ORIGIN_A });
  assert.equal(
    adapter.computeTargetId(),
    null,
    "the statement must correct an adoption that beat it, not defer to it"
  );

  state.onlineTargetId = null;
  assert.equal(adapter.computeTargetId(), null);
});

test("ISS-9164 (whitlockk, #6867): the auth-aware accessor drops a live target once the account is gone", () => {
  const state = signedInState();
  const adapter = adapterOver(state);
  assert.equal(adapter.authenticatedComputeTargetId(), TARGET);

  state.identity = null;
  state.authStatus = DesktopAuthStatus.SignedOut;

  assert.equal(
    adapter.computeTargetId(),
    TARGET,
    "the sync lane's read must still hold the live id through the identity-null window"
  );
  assert.equal(
    adapter.authenticatedComputeTargetId(),
    null,
    "a signed-out install must not stamp its prior target on the unauthenticated updater feed"
  );
});

function desktopUpdateWiringDeps(sourceFile: SourceFile): Node {
  const start = callsIn(sourceFile).find(
    (call) => dottedName(call.expression) === "installDesktopUpdateLane"
  );
  const deps = start?.arguments[0];
  if (!deps) {
    throw new Error(
      "app.ts must install the desktop update lane from an explicit deps object"
    );
  }
  return deps;
}

test("ISS-9164 (whitlockk, #6867): the updater lane is wired to the auth-aware accessor", () => {
  const sourceFile = parseAppModule();

  assert.deepEqual(
    wiringsOf(desktopUpdateWiringDeps(sourceFile), "getComputeTargetId"),
    ["this.updaterComputeTargetId"]
  );
  assert.deepEqual(
    callsIn(appMethodBody(sourceFile, "updaterComputeTargetId")).map((call) =>
      dottedName(call.expression)
    ),
    ["this.sessionSyncIdentity.authenticatedComputeTargetId"]
  );
});

function appMethodBody(sourceFile: SourceFile, name: string): Node {
  let found: Node | undefined;
  const visit = (node: Node): void => {
    if (
      !found &&
      isMethodDeclaration(node) &&
      isIdentifier(node.name) &&
      node.name.text === name
    ) {
      found = node.body ?? node;
    }
    forEachChild(node, visit);
  };
  forEachChild(sourceFile, visit);
  if (!found) {
    throw new Error(`app.ts declares no ${name}() method`);
  }
  return found;
}
