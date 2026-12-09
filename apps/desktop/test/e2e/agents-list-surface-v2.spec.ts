import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import {
  AgentComponentKind,
  Harness,
} from "@repo/api/src/types/agent-component.ts";
import { encodeComponentSlug } from "@repo/api/src/types/agent-component-analytics.ts";
import { LIST_TOOLBAR_SEARCH_LABEL } from "@repo/app/shared/components/list-toolbar-copy.ts";
import { clickRowLinkInScrollBand } from "../../../../e2e/helpers/list-surface-row-link";
import { expectSurfaceOwnsRowScroll } from "../../../../e2e/helpers/list-surface-scroll-ownership";
import { MIN_WINDOW_WIDTH } from "../../src/shared/window-defaults.js";
import {
  gotoNav,
  launchDesktopApp,
  seedDesktopFeatureFlags,
  waitForLocalAgentComponentList,
} from "./helpers/desktop-app";
import {
  type AgentComponentProvenanceSeed,
  seedAgentComponents,
  waitForAgentComponentsSchema,
} from "./helpers/seed-agent-components-db";

const V2_SURFACE_TEST_ID = "agents-list-surface-v2";

const V2_SCROLL_TEST_ID = "agents-list-surface-v2-scroll";

const AGENTS_SURFACE_HONESTY_FLAG_KEY = "agents-surface-honesty";

const COMPONENTS_CARD_INFO_NAME = "About Components";

const WIDE_VIEWPORT = { height: 900, width: 1380 };
const NARROW_VIEWPORT = { height: 760, width: MIN_WINDOW_WIDTH };
const MOUNT_TIMEOUT_MS = 30_000;
const AGENTS_SEARCH_LABEL = LIST_TOOLBAR_SEARCH_LABEL;
const PLUGINS_TAB_LABEL = "Plugins";

const PAGER_NEXT_NAME = "Go to next page";

const SUBAGENT_NAME = "iss-9398-orchestrator";
const PLUGIN_NAME = "iss-9398-release-notes";

const SUBAGENT_SLUG = encodeComponentSlug(
  AgentComponentKind.Subagent,
  SUBAGENT_NAME
);
const NOT_FOUND_TITLE = "Component not found";

const SEEDED_CARD_COUNT = 4;

const SEEDED_COMPONENTS: AgentComponentProvenanceSeed[] = [
  {
    componentKind: AgentComponentKind.Subagent,
    externalId: SUBAGENT_NAME,
    harness: Harness.Claude,
    id: SUBAGENT_NAME,
  },
  {
    componentKind: AgentComponentKind.Plugin,
    externalId: PLUGIN_NAME,
    harness: Harness.Claude,
    id: PLUGIN_NAME,
  },
];

const SCROLL_INVENTORY_KINDS = [
  AgentComponentKind.Subagent,
  AgentComponentKind.Skill,
  AgentComponentKind.Command,
  AgentComponentKind.Plugin,
] as const;
const SCROLL_INVENTORY: AgentComponentProvenanceSeed[] = Array.from(
  { length: 60 },
  (_, index) => {
    const name = `prd706-scroll-proof-${String(index).padStart(2, "0")}`;
    return {
      componentKind:
        SCROLL_INVENTORY_KINDS[index % SCROLL_INVENTORY_KINDS.length],
      externalId: name,
      harness: Harness.Claude,
      id: name,
    };
  }
);

test.describe("Agents list surface v2 (ISS-9398)", () => {
  test("mounts the complete surface, with its Plugins inventory", async () => {
    test.setTimeout(300_000);

    await withSeededDesktopProfile({ prefix: "iss-9398-on" }, async (page) => {
      await openSeededAgentsCatalog(page, SUBAGENT_NAME);
      await expect(page.getByText(SUBAGENT_NAME).first()).toBeVisible({
        timeout: MOUNT_TIMEOUT_MS,
      });
      await expect(page.getByTestId(V2_SURFACE_TEST_ID)).toBeVisible({
        timeout: MOUNT_TIMEOUT_MS,
      });
      const grid = page.getByTestId(V2_SURFACE_TEST_ID).getByRole("grid");
      await expect(grid).toBeVisible();
      await expect(
        grid.getByRole("gridcell").getByRole("link", { name: SUBAGENT_NAME })
      ).toBeVisible();

      await openSeededAgentsCatalog(page, PLUGIN_NAME);
      await page.getByLabel(PLUGINS_TAB_LABEL).click();
      await expect(page.getByText(PLUGIN_NAME).first()).toBeVisible({
        timeout: MOUNT_TIMEOUT_MS,
      });
    });
  });

  test("follows a v2 row into the agent detail route", async () => {
    test.setTimeout(300_000);

    await withSeededDesktopProfile(
      { prefix: "iss-9398-detail" },
      async (page) => {
        await openSeededAgentsCatalog(page, SUBAGENT_NAME);
        await expect(page.getByTestId(V2_SURFACE_TEST_ID)).toBeVisible({
          timeout: MOUNT_TIMEOUT_MS,
        });

        const rowLink = page.getByRole("link", { name: SUBAGENT_NAME }).first();
        await expect(rowLink).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });

        await expect(rowLink).toHaveAttribute(
          "href",
          `#/agents/${encodeURIComponent(SUBAGENT_SLUG)}`
        );
        await rowLink.click();

        await expect(
          page.getByRole("heading", { exact: true, name: SUBAGENT_NAME })
        ).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
        await expect(page.getByText(NOT_FOUND_TITLE)).toHaveCount(0);
      }
    );
  });

  test("keeps narrow card fields and actions", async () => {
    test.setTimeout(300_000);
    await withSeededDesktopProfile(
      { prefix: "iss-11264-narrow-cards" },
      async (page) => {
        await openSeededAgentsCatalog(page, SUBAGENT_NAME);
        await page.setViewportSize(NARROW_VIEWPORT);
        const rows = page.getByTestId(V2_SCROLL_TEST_ID);
        await expect(
          rows.getByRole("link", { name: SUBAGENT_NAME })
        ).toBeVisible({
          timeout: MOUNT_TIMEOUT_MS,
        });
        await expect(
          rows.getByText("Invocations", { exact: true })
        ).toBeVisible();
        await rows.getByRole("button", { name: "Component actions" }).click();
        await expect(
          page.getByRole("menuitem", { name: "Open detail" })
        ).toHaveAttribute(
          "href",
          `#/agents/${encodeURIComponent(SUBAGENT_SLUG)}`
        );
        await expect(
          page.getByRole("menuitem", { name: "Copy component name" })
        ).toBeVisible();
      }
    );
  });

  test("bounds the row band to the window and scrolls it to later rows", async () => {
    test.setTimeout(300_000);

    await withSeededDesktopProfile(
      { components: SCROLL_INVENTORY, prefix: "prd706-scroll" },
      async (page) => {
        await openAgentsCatalog(page);
        const surface = page.getByTestId(V2_SURFACE_TEST_ID);
        const scrollBand = surface.getByTestId(V2_SCROLL_TEST_ID);
        await expect(
          scrollBand.getByRole("gridcell").getByRole("link").first()
        ).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });

        await expectSurfaceOwnsRowScroll({
          page,
          pinnedControls: [
            surface.getByLabel(AGENTS_SEARCH_LABEL),
            surface.getByRole("button", { name: COMPONENTS_CARD_INFO_NAME }),
            surface.getByRole("link", { name: PAGER_NEXT_NAME }),
          ],
          scrollBand,
          surface,
        });
      }
    );
  });

  test("minimum width keeps the pinned KPI strip to one rank above a usable row band", async () => {
    test.setTimeout(300_000);

    await withSeededDesktopProfile(
      { metricsPinned: true, prefix: "iss-9282-narrow" },
      async (page) => {
        await openSeededAgentsCatalog(page, SUBAGENT_NAME);
        await expect(page.getByTestId(V2_SURFACE_TEST_ID)).toBeVisible({
          timeout: MOUNT_TIMEOUT_MS,
        });
        await page.setViewportSize(NARROW_VIEWPORT);

        const strip = page
          .getByRole("button", { name: COMPONENTS_CARD_INFO_NAME })
          .locator("xpath=ancestor::*[@data-density][1]");
        await expect
          .poll(() =>
            strip.evaluate((row) => {
              const tops = Array.from(row.children, (card) =>
                Math.round(card.getBoundingClientRect().top)
              );
              return {
                cards: row.children.length,
                ranks: new Set(tops).size,
                scrollsItself: row.scrollWidth > row.clientWidth,
              };
            })
          )
          .toEqual({ cards: SEEDED_CARD_COUNT, ranks: 1, scrollsItself: true });

        await clickRowLinkInScrollBand(
          page
            .getByTestId(V2_SCROLL_TEST_ID)
            .getByRole("link", { exact: true, name: SUBAGENT_NAME }),
          V2_SCROLL_TEST_ID
        );
        await expect(
          page.getByRole("heading", { exact: true, name: SUBAGENT_NAME })
        ).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
      }
    );
  });
});

async function openSeededAgentsCatalog(
  page: Page,
  needle: string
): Promise<void> {
  await openAgentsCatalog(page);
  const search = page.getByLabel(AGENTS_SEARCH_LABEL);
  await expect(search).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
  await search.fill(needle);
}

async function openAgentsCatalog(page: Page): Promise<void> {
  await page.setViewportSize(WIDE_VIEWPORT);
  await waitForLocalAgentComponentList(page, MOUNT_TIMEOUT_MS);
  await gotoNav(page, "agents");
}

async function withSeededDesktopProfile(
  {
    components = SEEDED_COMPONENTS,
    metricsPinned = false,
    prefix,
  }: {
    components?: AgentComponentProvenanceSeed[];
    metricsPinned?: boolean;
    prefix: string;
  },
  run: (page: Page) => Promise<void>
): Promise<void> {
  const claudeHome = fs.mkdtempSync(
    path.join(os.tmpdir(), `${prefix}-claude-`)
  );
  const codexHome = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-codex-`));
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-udd-`));
  const env = { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome };
  const seedGate = (dir: string) => {
    seedDesktopFeatureFlags(dir, {
      [AGENTS_SURFACE_HONESTY_FLAG_KEY]: metricsPinned,
    });
  };

  try {
    const first = await launchDesktopApp({
      beforeLaunch: seedGate,
      env,
      keepUserDataDir: true,
      userDataDir,
    });
    try {
      await waitForAgentComponentsSchema(userDataDir);
    } finally {
      await first.cleanup();
    }

    await seedAgentComponents(userDataDir, components);

    const { page, cleanup } = await launchDesktopApp({
      beforeLaunch: seedGate,
      env,
      keepUserDataDir: true,
      userDataDir,
    });
    try {
      await run(page);
    } finally {
      await cleanup();
    }
  } finally {
    fs.rmSync(userDataDir, { force: true, recursive: true });
    fs.rmSync(claudeHome, { force: true, recursive: true });
    fs.rmSync(codexHome, { force: true, recursive: true });
  }
}
