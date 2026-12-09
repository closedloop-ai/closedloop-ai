import fs from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import os from "node:os";
import path from "node:path";
import {
  type ElectronApplication,
  expect,
  type Locator,
  type Page,
  test,
} from "@playwright/test";
import {
  type AgentComponent,
  AgentComponentKind,
  type AgentComponentListResponse,
  Harness,
  SourceType,
} from "@repo/api/src/types/agent-component.ts";
import { orgScopedViewStateKey } from "../../../../packages/app/shared/lib/org-scoped-view-state-key.ts";
import { DesktopAuthStatus } from "../../src/shared/contracts.js";
import { launchAuthenticatedDesktopApp } from "./helpers/authenticated-desktop-app";
import {
  AUTHENTICATED_ACCESS_TOKEN,
  AUTHENTICATED_GATEWAY_ID,
  AUTHENTICATED_ORGANIZATION_ID,
  AUTHENTICATED_USER_ID,
  rejectUnauthorized,
  seedAuthenticatedDesktopSession,
  startAuthenticatedBranchCloudServer,
  writeApiResult,
} from "./helpers/branch-details-authenticated-cloud";
import {
  drainedCloudReadReadiness,
  gotoHash,
  launchDesktopApp,
  seedDesktopFeatureFlags,
  seedDesktopSettings,
  waitForLocalAgentComponentList,
} from "./helpers/desktop-app";
import {
  E2E_DESKTOP_FEATURE_FLAG_SEED,
  E2E_DESKTOP_SETTINGS_SEED,
} from "./helpers/e2e-desktop-settings-seed";
import {
  type AgentComponentProvenanceSeed,
  seedAgentComponents,
} from "./helpers/seed-agent-components-db";
import { waitForBranchesSchema } from "./helpers/seed-branches-db";

const DESKTOP_VIEWPORT = { height: 900, width: 1380 };

const MOUNT_TIMEOUT_MS = 30_000;

const HIDDEN_COLUMN_ID = "source";
const HIDDEN_COLUMN_SWITCH_LABEL = "Source";
const SURVIVING_COLUMN_IDS = ["type", "harness"] as const;

const ORG_SCOPED_TABLE_VIEW_STATE_FLAG_KEY = "org-scoped-table-view-state";

const DESKTOP_SAVED_VIEW_KEY = "agents:saved-view:agents:desktop";
const ORG_SCOPED_DESKTOP_SAVED_VIEW_KEY = orgScopedViewStateKey(
  DESKTOP_SAVED_VIEW_KEY,
  AUTHENTICATED_USER_ID,
  AUTHENTICATED_ORGANIZATION_ID
);
const WEB_SAVED_VIEW_KEY = "agents:saved-view:agents:web";

const PRE_RELOAD_MARKER = "__iss6645PreReload";

const UNRECOGNIZED_COLUMN_ID = "iss-9447-column-from-a-newer-build";

const ANCHOR_COMPONENT_NAME = "acme/iss-6645-ship-it";

const SEEDED_COMPONENTS: AgentComponentProvenanceSeed[] = [
  {
    componentKind: AgentComponentKind.Command,
    externalId: ANCHOR_COMPONENT_NAME,
    harness: "claude",
    id: "iss-6645-command",
    sourceUrl: "https://github.com/acme/deploy-tools",
  },
  {
    componentKind: AgentComponentKind.Tool,
    externalId: "acme/iss-6645-grep-runner",
    harness: "codex",
    id: "iss-6645-tool",
    sourceUrl: "https://github.com/acme/search-tools",
  },
  {
    componentKind: AgentComponentKind.Skill,
    externalId: "acme/iss-6645-release-notes",
    harness: "opencode",
    id: "iss-6645-skill",
    sourceUrl: "https://github.com/acme/release-tools",
  },
];

const SEEDED_CLOUD_COMPONENTS: readonly AgentComponent[] = [
  makeComponent({
    harness: Harness.Claude,
    invocations: 31,
    kind: AgentComponentKind.Command,
    name: ANCHOR_COMPONENT_NAME,
    source: "acme/deploy-tools",
  }),
  makeComponent({
    harness: Harness.Codex,
    invocations: 17,
    kind: AgentComponentKind.Tool,
    name: "acme/iss-6645-grep-runner",
    source: "acme/search-tools",
  }),
  makeComponent({
    harness: Harness.Opencode,
    invocations: 8,
    kind: AgentComponentKind.Skill,
    name: "acme/iss-6645-release-notes",
    source: "acme/release-tools",
  }),
];

test.describe("Agents column visibility persistence at the desktop host (ISS-6645)", () => {
  test("a hidden column stays hidden across a reload, and returns when this surface's saved view is deleted", async () => {
    test.setTimeout(240_000);

    await withSeededDesktopProfile("iss-6645-columns", async (app, page) => {
      await page.setViewportSize(DESKTOP_VIEWPORT);
      await waitForLocalAgentComponentList(page, MOUNT_TIMEOUT_MS);

      await gotoHash(page, "/agents");
      await expect(catalogRow(page, ANCHOR_COMPONENT_NAME)).toHaveCount(1, {
        timeout: MOUNT_TIMEOUT_MS,
      });

      await expect(columnHeader(page, HIDDEN_COLUMN_ID)).toHaveCount(1);

      await openViewMenu(page);
      await expect(columnSwitch(page)).toBeChecked();
      await columnRow(page).click();
      await page.keyboard.press("Escape");

      await expect(columnHeader(page, HIDDEN_COLUMN_ID)).toHaveCount(0);
      await expectSurvivingColumnsPresent(page);

      await expect
        .poll(() =>
          readSavedViewIds(page, DESKTOP_SAVED_VIEW_KEY, "hiddenColumns")
        )
        .toContain(HIDDEN_COLUMN_ID);
      expect(await savedViewKeys(page, DESKTOP_SAVED_VIEW_KEY)).toEqual([
        DESKTOP_SAVED_VIEW_KEY,
      ]);
      expect(await savedViewKeys(page, WEB_SAVED_VIEW_KEY)).toEqual([]);

      await reloadProvingNewDocument(app, page);
      await waitForLocalAgentComponentList(page, MOUNT_TIMEOUT_MS);
      await expect(catalogRow(page, ANCHOR_COMPONENT_NAME)).toHaveCount(1, {
        timeout: MOUNT_TIMEOUT_MS,
      });

      await expect(columnHeader(page, HIDDEN_COLUMN_ID)).toHaveCount(0);
      await expectSurvivingColumnsPresent(page);

      await openViewMenu(page);
      await expect(columnSwitch(page)).not.toBeChecked();
      await page.keyboard.press("Escape");

      const deletedKeys = await deleteSavedViewKeys(
        page,
        DESKTOP_SAVED_VIEW_KEY
      );
      expect(deletedKeys.length).toBeGreaterThan(0);

      await reloadProvingNewDocument(app, page);
      await waitForLocalAgentComponentList(page, MOUNT_TIMEOUT_MS);
      await expect(catalogRow(page, ANCHOR_COMPONENT_NAME)).toHaveCount(1, {
        timeout: MOUNT_TIMEOUT_MS,
      });

      await expect(columnHeader(page, HIDDEN_COLUMN_ID)).toHaveCount(1);
      await expectSurvivingColumnsPresent(page);

      await openViewMenu(page);
      await expect(columnSwitch(page)).toBeChecked();
    });
  });

  test("a signed-in flag-on profile persists under the org-scoped key", async () => {
    test.setTimeout(240_000);

    await withSeededAuthenticatedDesktopProfile(
      "iss-10091-org-scoped-columns",
      async (app, page) => {
        await page.setViewportSize(DESKTOP_VIEWPORT);
        await expect
          .poll(() =>
            page.evaluate(() => window.desktopApi.getDesktopAuthState())
          )
          .toMatchObject({
            organizationId: AUTHENTICATED_ORGANIZATION_ID,
            status: DesktopAuthStatus.Authenticated,
            userId: AUTHENTICATED_USER_ID,
          });
        await gotoHash(page, "/agents");
        await expect(catalogRow(page, ANCHOR_COMPONENT_NAME)).toHaveCount(1, {
          timeout: MOUNT_TIMEOUT_MS,
        });
        await expect(columnHeader(page, HIDDEN_COLUMN_ID)).toHaveCount(1);

        await openViewMenu(page);
        await expect(columnSwitch(page)).toBeChecked();
        await columnRow(page).click();
        await page.keyboard.press("Escape");
        await expect(columnHeader(page, HIDDEN_COLUMN_ID)).toHaveCount(0);

        await expect
          .poll(() => savedViewKeys(page, DESKTOP_SAVED_VIEW_KEY))
          .toEqual([requireOrgScopedDesktopSavedViewKey()]);
        await expect
          .poll(() =>
            readSavedViewIds(page, DESKTOP_SAVED_VIEW_KEY, "hiddenColumns")
          )
          .toContain(HIDDEN_COLUMN_ID);
        expect(await savedViewKeys(page, WEB_SAVED_VIEW_KEY)).toEqual([]);

        await reloadProvingNewDocument(app, page);
        await expect(catalogRow(page, ANCHOR_COMPONENT_NAME)).toHaveCount(1, {
          timeout: MOUNT_TIMEOUT_MS,
        });
        await expect(columnHeader(page, HIDDEN_COLUMN_ID)).toHaveCount(0);
        await expectSurvivingColumnsPresent(page);
      }
    );
  });

  test("a stored column id this build has no column for is carried, not dropped", async () => {
    test.setTimeout(240_000);

    await withSeededDesktopProfile(
      "iss-9447-carried-ids",
      async (app, page) => {
        await page.setViewportSize(DESKTOP_VIEWPORT);
        await waitForLocalAgentComponentList(page, MOUNT_TIMEOUT_MS);

        await gotoHash(page, "/agents");
        await expect(catalogRow(page, ANCHOR_COMPONENT_NAME)).toHaveCount(1, {
          timeout: MOUNT_TIMEOUT_MS,
        });

        await openViewMenu(page);
        await expect(columnSwitch(page)).toBeChecked();
        await columnRow(page).click();
        await page.keyboard.press("Escape");
        await expect
          .poll(() =>
            readSavedViewIds(page, DESKTOP_SAVED_VIEW_KEY, "hiddenColumns")
          )
          .toContain(HIDDEN_COLUMN_ID);

        await seedUnrecognizedColumnId(page, DESKTOP_SAVED_VIEW_KEY);

        await reloadProvingNewDocument(app, page);
        await waitForLocalAgentComponentList(page, MOUNT_TIMEOUT_MS);
        await expect(catalogRow(page, ANCHOR_COMPONENT_NAME)).toHaveCount(1, {
          timeout: MOUNT_TIMEOUT_MS,
        });

        await expect(columnHeader(page, UNRECOGNIZED_COLUMN_ID)).toHaveCount(0);
        await expectSurvivingColumnsPresent(page);

        await openViewMenu(page);
        await expect(columnSwitch(page)).not.toBeChecked();
        await columnRow(page).click();
        await page.keyboard.press("Escape");
        await expect(columnHeader(page, HIDDEN_COLUMN_ID)).toHaveCount(1);

        await expect
          .poll(() =>
            readSavedViewIds(page, DESKTOP_SAVED_VIEW_KEY, "hiddenColumns")
          )
          .toEqual([UNRECOGNIZED_COLUMN_ID]);
        await expect
          .poll(() =>
            readSavedViewIds(page, DESKTOP_SAVED_VIEW_KEY, "columnOrder")
          )
          .toContain(UNRECOGNIZED_COLUMN_ID);
      }
    );
  });
});

async function openViewMenu(page: Page): Promise<void> {
  await page.getByRole("button", { exact: true, name: "Options" }).click();
  await expect(columnSwitch(page)).toBeVisible();
}

async function expectSurvivingColumnsPresent(page: Page): Promise<void> {
  for (const columnId of SURVIVING_COLUMN_IDS) {
    await expect(columnHeader(page, columnId)).toHaveCount(1);
  }
}

async function reloadProvingNewDocument(
  app: ElectronApplication,
  page: Page
): Promise<void> {
  await page.evaluate((marker) => {
    (globalThis as unknown as Record<string, boolean>)[marker] = true;
  }, PRE_RELOAD_MARKER);

  await Promise.all([
    page.waitForEvent("framenavigated"),
    app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.webContents.reload();
    }),
  ]);
  await page.waitForLoadState("domcontentloaded");

  await expect
    .poll(() =>
      page.evaluate(
        (marker) =>
          (globalThis as unknown as Record<string, boolean>)[marker] === true,
        PRE_RELOAD_MARKER
      )
    )
    .toBe(false);
}

async function savedViewKeys(page: Page, baseKey: string): Promise<string[]> {
  return await page.evaluate((base) => {
    const userScopedPrefix = `${base}:u:`;
    const orgScopedPrefix = `${base}::id:`;
    return Object.keys(globalThis.localStorage).filter(
      (key) =>
        key === base ||
        key.startsWith(userScopedPrefix) ||
        key.startsWith(orgScopedPrefix)
    );
  }, baseKey);
}

async function readSavedViewIds(
  page: Page,
  baseKey: string,
  axis: "hiddenColumns" | "columnOrder"
): Promise<string[]> {
  const [key] = await savedViewKeys(page, baseKey);
  if (key === undefined) {
    return [];
  }
  const raw = await page.evaluate(
    (storageKey) => globalThis.localStorage.getItem(storageKey),
    key
  );
  if (raw === null) {
    return [];
  }
  const parsed: unknown = JSON.parse(raw);
  const ids =
    typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, unknown>)[axis]
      : undefined;
  return Array.isArray(ids)
    ? ids.filter((entry): entry is string => typeof entry === "string")
    : [];
}

async function seedUnrecognizedColumnId(
  page: Page,
  baseKey: string
): Promise<void> {
  const [key] = await savedViewKeys(page, baseKey);
  if (key === undefined) {
    throw new Error(`No saved view stored under ${baseKey}`);
  }
  await page.evaluate(
    ({ columnId, storageKey }) => {
      const raw = globalThis.localStorage.getItem(storageKey);
      const stored = (raw === null ? {} : JSON.parse(raw)) as {
        columnOrder?: string[];
        hiddenColumns?: string[];
      };
      globalThis.localStorage.setItem(
        storageKey,
        JSON.stringify({
          ...stored,
          columnOrder: [columnId, ...(stored.columnOrder ?? [])],
          hiddenColumns: [...(stored.hiddenColumns ?? []), columnId],
        })
      );
    },
    { columnId: UNRECOGNIZED_COLUMN_ID, storageKey: key }
  );
}

async function deleteSavedViewKeys(
  page: Page,
  baseKey: string
): Promise<string[]> {
  const keys = await savedViewKeys(page, baseKey);
  await page.evaluate((toRemove) => {
    for (const key of toRemove) {
      globalThis.localStorage.removeItem(key);
    }
  }, keys);
  return keys;
}

function columnHeader(page: Page, columnId: string): Locator {
  return page.locator(`[role="columnheader"][data-column-id="${columnId}"]`);
}

function columnSwitch(page: Page): Locator {
  return columnRow(page).getByRole("switch");
}

function columnRow(page: Page): Locator {
  return page.getByRole("menuitem", {
    exact: true,
    name: HIDDEN_COLUMN_SWITCH_LABEL,
  });
}

function catalogRow(page: Page, componentName: string): Locator {
  return page.getByRole("row").filter({ hasText: componentName });
}

async function withSeededAuthenticatedDesktopProfile(
  prefix: string,
  run: (app: ElectronApplication, page: Page) => Promise<void>
): Promise<void> {
  const server = await startAuthenticatedBranchCloudServer({
    extraRoutes: routeAuthenticatedAgentComponents,
  });
  const claudeHome = fs.mkdtempSync(
    path.join(os.tmpdir(), `${prefix}-claude-`)
  );
  const codexHome = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-codex-`));
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-udd-`));
  const env = {
    CLAUDE_HOME: claudeHome,
    CL_AUTH_API_ORIGIN: server.origin,
    CODEX_HOME: codexHome,
  };

  try {
    const sessionSeedLaunch = await launchAuthenticatedDesktopApp({
      env,
      userDataDir,
    });
    try {
      await waitForBranchesSchema(userDataDir);
      await seedAuthenticatedDesktopSession(sessionSeedLaunch.app, userDataDir);
    } finally {
      await sessionSeedLaunch.cleanup();
    }

    await seedAgentComponents(userDataDir, SEEDED_COMPONENTS);

    const { app, page, cleanup } = await launchAuthenticatedDesktopApp({
      beforeLaunch: (launchUserDataDir) => {
        const configId = "iss-10091-local-auth-profile";
        seedDesktopSettings(launchUserDataDir, {
          ...E2E_DESKTOP_SETTINGS_SEED,
          activeConfigId: configId,
          apiOrigin: server.origin,
          cloudConnectionEnabled: true,
          savedConfigs: [
            {
              apiOrigin: server.origin,
              gatewayId: AUTHENTICATED_GATEWAY_ID,
              id: configId,
              name: "ISS-10091 Local Auth E2E",
              webAppOrigin: "http://127.0.0.1:3000",
            },
          ],
        });
        seedDesktopFeatureFlags(launchUserDataDir, {
          ...E2E_DESKTOP_FEATURE_FLAG_SEED,
          [ORG_SCOPED_TABLE_VIEW_STATE_FLAG_KEY]: true,
        });
      },
      cloudReadReadiness: drainedCloudReadReadiness(),
      env,
      userDataDir,
    });
    try {
      await run(app, page);
    } finally {
      await cleanup();
    }
  } finally {
    await server.close();
    fs.rmSync(userDataDir, { force: true, recursive: true });
    fs.rmSync(claudeHome, { force: true, recursive: true });
    fs.rmSync(codexHome, { force: true, recursive: true });
  }
}

async function withSeededDesktopProfile(
  prefix: string,
  run: (app: ElectronApplication, page: Page) => Promise<void>
): Promise<void> {
  const claudeHome = fs.mkdtempSync(
    path.join(os.tmpdir(), `${prefix}-claude-`)
  );
  const codexHome = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-codex-`));
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-udd-`));
  const env = { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome };

  try {
    const first = await launchDesktopApp({
      env,
      keepUserDataDir: true,
      userDataDir,
    });
    try {
      await waitForBranchesSchema(userDataDir);
    } finally {
      await first.cleanup();
    }

    await seedAgentComponents(userDataDir, SEEDED_COMPONENTS);

    const { app, page, cleanup } = await launchDesktopApp({
      env,
      keepUserDataDir: true,
      userDataDir,
    });
    try {
      await run(app, page);
    } finally {
      await cleanup();
    }
  } finally {
    fs.rmSync(userDataDir, { force: true, recursive: true });
    fs.rmSync(claudeHome, { force: true, recursive: true });
    fs.rmSync(codexHome, { force: true, recursive: true });
  }
}

function requireOrgScopedDesktopSavedViewKey(): string {
  if (!ORG_SCOPED_DESKTOP_SAVED_VIEW_KEY) {
    throw new Error(
      "Desktop e2e authenticated fixture must include an organization."
    );
  }
  return ORG_SCOPED_DESKTOP_SAVED_VIEW_KEY;
}

function routeAuthenticatedAgentComponents(
  request: IncomingMessage,
  response: ServerResponse
): boolean {
  const requestUrl = new URL(request.url ?? "/", "http://127.0.0.1");
  if (
    request.method !== "GET" ||
    agentComponentsPath(requestUrl.pathname) !== "/agent-components"
  ) {
    return false;
  }
  if (
    request.headers.authorization !== `Bearer ${AUTHENTICATED_ACCESS_TOKEN}`
  ) {
    rejectUnauthorized(response);
    return true;
  }
  writeApiResult(response, makeListResponse([...SEEDED_CLOUD_COMPONENTS]));
  return true;
}

function agentComponentsPath(pathname: string): string {
  return pathname.startsWith("/api/agent-components")
    ? pathname.slice("/api".length)
    : pathname;
}

function makeComponent({
  harness,
  invocations,
  kind,
  name,
  source,
}: {
  harness: Harness;
  invocations: number;
  kind: AgentComponentKind;
  name: string;
  source: string;
}): AgentComponent {
  return {
    collaborators: [],
    computeTargetIds: [],
    firstSeenAt: "2026-01-01T00:00:00.000Z",
    harness,
    honestSource: {
      hasProvenance: false,
      source: null,
      sourceType: SourceType.Local,
    },
    id: name,
    invocations,
    kind,
    lastSeenAt: "2026-06-01T00:00:00.000Z",
    locPerDollar: null,
    name,
    sessions: invocations,
    slug: `${kind}::${name}`,
    source,
    sourceType: SourceType.Repo,
    trend: [],
  };
}

function makeListResponse(items: AgentComponent[]): AgentComponentListResponse {
  return { hasMore: false, items, total: items.length };
}
