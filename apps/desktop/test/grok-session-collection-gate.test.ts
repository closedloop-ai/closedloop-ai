import assert from "node:assert/strict";
import { GROK_SESSION_COLLECTION_FLAG_KEY } from "@repo/api/src/types/grok-session-collection-flag";
import { Harness } from "@repo/lib/harness/types";
import { afterEach, describe, test } from "vitest";
import {
  createDesktopMainFeatureFlagAssignmentStore,
  publishDesktopMainFeatureFlagAssignmentStore,
} from "../src/main/auth/desktop-feature-flag-assignment.js";
import { getActiveCollectionMode } from "../src/main/collectors/engine/collection-mode.js";
import { CollectorManager } from "../src/main/collectors/engine/collector-manager.js";
import { harnessScanRoots } from "../src/main/collectors/engine/harness-scan-roots.js";
import { createGrokCollector } from "../src/main/collectors/grok/grok-collector.js";
import { getGrokSessionsDir } from "../src/main/collectors/grok/grok-home.js";
import type { FileHarnessCollector } from "../src/main/collectors/types.js";
import { watchGrokSessionCollectionFlag } from "../src/main/settings/grok-collection-flag.js";
import { DESKTOP_COLLECT_GROK_ENABLED_FEATURE_FLAG_KEY } from "../src/shared/feature-flags-collection.js";
import {
  cleanupFeatureFlagStores,
  makeFeatureFlagStore,
} from "./feature-flags-store-fixture.js";
import {
  chunk,
  SESSION_ID,
  SUMMARY,
  update,
  writeSession,
} from "./grok-session-fixtures.js";
import {
  cleanupTempDirs,
  makeTempDir,
} from "./normalized-session-test-utils.js";

const SUBJECT = "user-1";
const NO_HOOKS = { claude: false };

function publishAssignment(flags: Record<string, boolean>) {
  const store = createDesktopMainFeatureFlagAssignmentStore({
    fetchAssignment: () =>
      Promise.resolve({ userId: SUBJECT, resolved: true, flags }),
    retryDelaysMs: [],
  });
  publishDesktopMainFeatureFlagAssignmentStore(store);
  return store;
}

function seedGrokHome(): string {
  const root = makeTempDir("grok-gate-home-");
  process.env.GROK_HOME = root;
  return writeSession(root, SESSION_ID, {
    summary: SUMMARY,
    updates: [update(0, chunk("user_message_chunk", "hi"))],
  });
}

function grokScanRoots(): string[] | undefined {
  return harnessScanRoots().find(({ harness }) => harness === Harness.Grok)
    ?.roots;
}

const originalGrokHome = process.env.GROK_HOME;

afterEach(async () => {
  publishDesktopMainFeatureFlagAssignmentStore(null);
  cleanupFeatureFlagStores();
  if (originalGrokHome === undefined) {
    Reflect.deleteProperty(process.env, "GROK_HOME");
  } else {
    process.env.GROK_HOME = originalGrokHome;
  }
  await cleanupTempDirs();
});

describe("the Grok collector follows grok-session-collection", () => {
  test("lists and watches nothing before the assignment resolves (signed out reads the same)", () => {
    seedGrokHome();
    publishAssignment({ [GROK_SESSION_COLLECTION_FLAG_KEY]: true });
    const collector = createGrokCollector();

    assert.deepEqual(collector.listSources(), []);
    assert.deepEqual(collector.watchRoots(), []);
  });

  test("lists and watches the sessions root once the key resolves on", async () => {
    const source = seedGrokHome();
    const store = publishAssignment({
      [GROK_SESSION_COLLECTION_FLAG_KEY]: true,
    });
    await store.resolveFor(SUBJECT);
    const collector = createGrokCollector();

    assert.deepEqual(collector.listSources(), [source]);
    assert.deepEqual(collector.watchRoots(), [getGrokSessionsDir()]);
  });

  test("lists nothing when the key resolves off", async () => {
    seedGrokHome();
    const store = publishAssignment({});
    await store.resolveFor(SUBJECT);

    assert.deepEqual(createGrokCollector().listSources(), []);
  });

  test("the file-access probe gives Grok no root while the key is off", async () => {
    const store = publishAssignment({});
    await store.resolveFor(SUBJECT);
    assert.deepEqual(grokScanRoots(), []);

    const on = publishAssignment({ [GROK_SESSION_COLLECTION_FLAG_KEY]: true });
    await on.resolveFor(SUBJECT);
    assert.deepEqual(grokScanRoots(), [getGrokSessionsDir()]);
  });

  test("a manager built with no collector-enabled state never lists or parses a Grok source while the key is off", async () => {
    seedGrokHome();
    const grok = createGrokCollector();
    const listed: string[][] = [];
    const parsed: string[] = [];
    const spy: FileHarnessCollector = {
      ...grok,
      listSources: () => {
        const sources = grok.listSources();
        listed.push(sources);
        return sources;
      },
      parse: (source) => {
        parsed.push(source);
        return grok.parse(source);
      },
    };
    const imported: string[] = [];
    let bootImportDone: () => void = () => undefined;
    const bootImport = new Promise<void>((resolve) => {
      bootImportDone = resolve;
    });
    const manager = new CollectorManager({
      importer: {
        importSession: (session) => {
          imported.push(session.sessionId);
          return { skipped: false, reactivated: false };
        },
      },
      stateDir: makeTempDir("grok-gate-state-"),
      emit: () => undefined,
      getCollectionMode: (harness) =>
        getActiveCollectionMode(harness, NO_HOOKS),
      collectors: [spy],
      onBootImportComplete: () => bootImportDone(),
    });

    manager.start();
    await bootImport;
    await manager.stop();

    assert.ok(listed.length > 0, "the boot pass asked the collector");
    assert.deepEqual(listed.flat(), []);
    assert.deepEqual(parsed, []);
    assert.deepEqual(imported, []);
  });
});

describe("the collectGrokEnabled toggle", () => {
  test("stays on the settings path with the other per-tool toggles", () => {
    const settings = makeFeatureFlagStore();
    assert.equal(settings.getCollectorEnabledState().grok, true);

    settings.setFlag(DESKTOP_COLLECT_GROK_ENABLED_FEATURE_FLAG_KEY, false);

    assert.equal(settings.getCollectorEnabledState().grok, false);
    assert.equal(
      getActiveCollectionMode(
        Harness.Grok,
        NO_HOOKS,
        settings.getCollectorEnabledState()
      ),
      "disabled"
    );
  });
});

describe("watchGrokSessionCollectionFlag", () => {
  test("reports the flip when the verdict settles on", async () => {
    const store = publishAssignment({
      [GROK_SESSION_COLLECTION_FLAG_KEY]: true,
    });
    let flips = 0;
    const unsubscribe = watchGrokSessionCollectionFlag(() => {
      flips += 1;
    });

    await store.resolveFor(SUBJECT);

    assert.equal(flips, 1);
    unsubscribe();
  });

  test("stays quiet when the assignment settles with the key off", async () => {
    const store = publishAssignment({ "some-other-key": true });
    let flips = 0;
    const unsubscribe = watchGrokSessionCollectionFlag(() => {
      flips += 1;
    });

    await store.resolveFor(SUBJECT);

    assert.equal(flips, 0);
    unsubscribe();
  });
});
