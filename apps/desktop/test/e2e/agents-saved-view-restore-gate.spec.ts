import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import {
  AgentComponentKind,
  AgentComponentSortDir,
  AgentComponentSortKey,
  Harness,
} from "@repo/api/src/types/agent-component.ts";
import { AGENTS_BOUNDED_PAGE_DATA_FLAG_KEY } from "@repo/api/src/types/agents-bounded-page-data-flag.ts";
import { AGENTS_LIST_LOADING_COPY } from "@repo/app/agents/lib/agents-list-state-copy.ts";
import {
  readAgentsPageDataRequests,
  resumeAgentsPageDataReads,
} from "./helpers/agents-page-data-gate";
import {
  gotoNavSettled,
  launchDesktopApp,
  seedDesktopFeatureFlags,
  waitForLocalAgentComponentList,
} from "./helpers/desktop-app";
import {
  type AgentComponentProvenanceSeed,
  seedAgentComponents,
  waitForAgentComponentsSchema,
} from "./helpers/seed-agent-components-db";

const WIDE_VIEWPORT = { height: 900, width: 1380 };

const MOUNT_TIMEOUT_MS = 60_000;
const AGENTS_NAV_ID = "agents";

const SAVED_VIEW_STORAGE_KEY = "agents:saved-view:agents:desktop";

const DEFAULT_SORT = {
  sortDir: AgentComponentSortDir.Asc,
  sortKey: AgentComponentSortKey.Name,
} as const;

const SAVED_VIEW = {
  columnOrder: [],
  hiddenColumns: [],
  sortDir: AgentComponentSortDir.Desc,
  sortKey: AgentComponentSortKey.Sessions,
} as const;

const LOADING_TEXT = AGENTS_LIST_LOADING_COPY.loadingLabel;
const EMPTY_TEXT = "No components yet.";

const MARKER_NAME = "iss-6141-restore-gate-marker";
const SECOND_NAME = "iss-6141-restore-gate-filler";

const EMPTY_SEEN_MARKER = "__iss6141AgentsEmptySeen";

test("the desktop Agents list's first bounded read uses the saved view, and the wait renders as loading, not empty", async () => {
  test.setTimeout(300_000);

  expect(SAVED_VIEW.sortKey).not.toBe(DEFAULT_SORT.sortKey);
  expect(SAVED_VIEW.sortDir).not.toBe(DEFAULT_SORT.sortDir);

  const dirs = makeProfileDirs("iss-6141-restore-gate");
  const env = { CLAUDE_HOME: dirs.claudeHome, CODEX_HOME: dirs.codexHome };
  const seedGate = (dir: string) => {
    seedDesktopFeatureFlags(dir, {
      [AGENTS_BOUNDED_PAGE_DATA_FLAG_KEY]: true,
    });
  };

  try {
    const first = await launchDesktopApp({
      beforeLaunch: seedGate,
      env,
      keepUserDataDir: true,
      userDataDir: dirs.userDataDir,
    });
    try {
      await waitForAgentComponentsSchema(dirs.userDataDir);
      await first.page.evaluate(
        ({ key, value }) => {
          globalThis.localStorage.setItem(key, JSON.stringify(value));
        },
        { key: SAVED_VIEW_STORAGE_KEY, value: SAVED_VIEW }
      );
    } finally {
      await first.cleanup();
    }

    await seedAgentComponents(dirs.userDataDir, seededComponents());

    const app = await launchDesktopApp({
      agentsPageDataGate: true,
      beforeLaunch: seedGate,
      env,
      keepUserDataDir: true,
      userDataDir: dirs.userDataDir,
    });
    try {
      await app.page.setViewportSize(WIDE_VIEWPORT);
      await waitForLocalAgentComponentList(app.page, MOUNT_TIMEOUT_MS);
      await observeEmptyState(app.page);
      const panel = await gotoNavSettled(
        app.page,
        AGENTS_NAV_ID,
        MOUNT_TIMEOUT_MS
      );

      await expect(panel.getByText(LOADING_TEXT, { exact: true })).toBeVisible({
        timeout: MOUNT_TIMEOUT_MS,
      });
      await expect(panel.getByText(EMPTY_TEXT, { exact: true })).toHaveCount(0);

      await resumeAgentsPageDataReads(app.app);
      await expect(catalogRow(panel, MARKER_NAME)).toHaveCount(1, {
        timeout: MOUNT_TIMEOUT_MS,
      });

      expect(await emptyStateEverRendered(app.page)).toBe(false);

      const requests = await readAgentsPageDataRequests(app.app);
      expect(requests).toHaveLength(1);
      for (const request of requests) {
        expect(request.sortBy).toBe(SAVED_VIEW.sortKey);
        expect(request.sortDir).toBe(SAVED_VIEW.sortDir);
      }
      expect(app.pageErrors).toEqual([]);
    } finally {
      await app.cleanup();
    }
  } finally {
    removeProfileDirs(dirs);
  }
});

function catalogRow(panel: Locator, componentName: string): Locator {
  return panel.getByRole("row").filter({ hasText: componentName });
}

async function observeEmptyState(page: Page): Promise<void> {
  await page.evaluate(
    ({ emptyText, marker }) => {
      const seen = globalThis as unknown as Record<string, boolean>;
      seen[marker] = false;
      new globalThis.MutationObserver((records) => {
        for (const record of records) {
          const texts = [
            ...Array.from(record.addedNodes, (node) => node.textContent),
            record.oldValue,
            record.target.textContent,
          ];
          if (texts.some((text) => text?.includes(emptyText))) {
            seen[marker] = true;
          }
        }
      }).observe(globalThis.document, {
        characterData: true,
        characterDataOldValue: true,
        childList: true,
        subtree: true,
      });
    },
    { emptyText: EMPTY_TEXT, marker: EMPTY_SEEN_MARKER }
  );
}

function emptyStateEverRendered(page: Page): Promise<boolean> {
  return page.evaluate(
    (marker) =>
      (globalThis as unknown as Record<string, boolean>)[marker] === true,
    EMPTY_SEEN_MARKER
  );
}

function seededComponents(): AgentComponentProvenanceSeed[] {
  return [seedRow(MARKER_NAME), seedRow(SECOND_NAME)];
}

function seedRow(name: string): AgentComponentProvenanceSeed {
  return {
    componentKind: AgentComponentKind.Subagent,
    externalId: name,
    harness: Harness.Claude,
    id: name,
    sourceUrl: "https://github.com/acme/iss-6141-pack",
  };
}

type ProfileDirs = {
  claudeHome: string;
  codexHome: string;
  userDataDir: string;
};

function makeProfileDirs(prefix: string): ProfileDirs {
  return {
    claudeHome: fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-claude-`)),
    codexHome: fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-codex-`)),
    userDataDir: fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-udd-`)),
  };
}

function removeProfileDirs(dirs: ProfileDirs): void {
  fs.rmSync(dirs.userDataDir, { force: true, recursive: true });
  fs.rmSync(dirs.claudeHome, { force: true, recursive: true });
  fs.rmSync(dirs.codexHome, { force: true, recursive: true });
}
