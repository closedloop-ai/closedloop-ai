import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { routableComponentSlug } from "@repo/api/src/types/agent-component-analytics.ts";
import {
  AgentComponentInvocationAnchorKind,
  AgentComponentInvocationAttributionStatus,
  AgentComponentInvocationEvidenceClass,
  AgentComponentInvocationKind,
  type AgentComponentInvocationReadRow,
  AgentComponentInvocationRelationship,
} from "@repo/api/src/types/agent-component-invocation.ts";
import type { AgentComponentInvocationSessionTreePage } from "@repo/api/src/types/agent-component-invocation-session-tree";
import { AGENTS_NAV_FLAG_KEY } from "@repo/api/src/types/agents-nav-flag.ts";
import { SESSION_TRACE_COMPONENT_DRILLDOWN_FLAG_KEY } from "@repo/api/src/types/session-trace-component-drilldown-flag.ts";
import { DesktopAuthStatus } from "../../src/shared/contracts.js";
import { launchAuthenticatedDesktopApp } from "./helpers/authenticated-desktop-app";
import {
  AUTHENTICATED_ORGANIZATION_ID,
  AUTHENTICATED_USER_ID,
  createAuthenticatedDesktopSessionRecord,
} from "./helpers/branch-details-authenticated-cloud";
import { drainedCloudReadReadiness, gotoHash } from "./helpers/desktop-app";
import { initializeDesktopProfileSchema } from "./helpers/initialize-desktop-profile-schema";
import { waitForBranchesSchema } from "./helpers/seed-branches-db";
import {
  type AuthenticatedSessionDetailCloudServer,
  CLOUD_SESSION_DETAIL_ID,
  seedCloudSessionDetailProfile,
  startAuthenticatedSessionDetailCloudServer,
} from "./helpers/session-detail-authenticated-cloud";

const SESSION_TRACE_TAB_FLAG_KEY = "session-trace-tab";

const READ_SOURCE_BADGE_FLAG_KEY = "session-detail-read-source";

const ROOT_COMPONENT_KEY = "iss-10737-desktop-root-command";
const CHILD_COMPONENT_KEY = "iss-10737-desktop-child-tool";

const ROOT_COMPONENT_SLUG =
  routableComponentSlug(
    AgentComponentInvocationKind.Command,
    ROOT_COMPONENT_KEY
  ) ?? "";
const ROOT_AGENT_DETAIL_HASH = `#/agents/${encodeURIComponent(ROOT_COMPONENT_SLUG)}`;
const ROOT_AGENT_DETAIL_READ_PATH = `/agent-components/${encodeURIComponent(ROOT_COMPONENT_SLUG)}`;

const CHART_NAME = "Session spans, outermost first";
const OVERVIEW_HEADING = /^Session Trace$/;

const MOUNT_TIMEOUT_MS = 30_000;
const ARM_TIMEOUT_MS = 240_000;

test.describe("Session Trace tab, desktop cloud read (ISS-10737)", () => {
  test("a cold ?tab=trace hash opens the chart, and Overview returns to the document", async () => {
    test.setTimeout(ARM_TIMEOUT_MS);

    await withCloudSessionDetail(traceFlags(true), async (page) => {
      const chart = page
        .getByRole("list", { name: CHART_NAME })
        .locator("visible=true");
      await expect(chart).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
      const rootRow = spanRow(chart, ROOT_COMPONENT_KEY);
      const childRow = spanRow(chart, CHILD_COMPONENT_KEY);
      await expect(rootRow).toHaveCount(1);
      await expect(rootRow).toBeVisible();
      await expect(childRow).toHaveCount(1);
      await expect(childRow).toBeVisible();
      await expect(overviewHeading(page)).toHaveCount(0);

      await page
        .getByRole("tab", { name: "Overview" })
        .locator("visible=true")
        .first()
        .click();

      await expect(overviewHeading(page)).toBeVisible();
      await expect(chart).toHaveCount(0);
    });
  });

  test("with the gate shut there is no tab bar, ?tab=trace lands on the document", async () => {
    test.setTimeout(ARM_TIMEOUT_MS);

    await withCloudSessionDetail(traceFlags(false), async (page) => {
      await expect(overviewHeading(page)).toBeVisible({
        timeout: MOUNT_TIMEOUT_MS,
      });
      await expect(page.getByRole("tab", { name: "Trace" })).toHaveCount(0);
      await expect(page.getByRole("list", { name: CHART_NAME })).toHaveCount(0);
    });
  });

  test("a selected span links its component to the agent detail route (ISS-11102)", async () => {
    test.setTimeout(ARM_TIMEOUT_MS);

    await withCloudSessionDetail(
      {
        ...traceFlags(true),
        [AGENTS_NAV_FLAG_KEY]: true,
        [SESSION_TRACE_COMPONENT_DRILLDOWN_FLAG_KEY]: true,
      },
      async (page, server) => {
        const inspector = await selectRootSpan(page);
        const componentLink = inspector.getByRole("link", {
          name: ROOT_COMPONENT_KEY,
        });
        await expect(componentLink).toBeVisible();
        await componentLink.click();

        await expect
          .poll(() => page.evaluate(() => window.location.hash))
          .toBe(ROOT_AGENT_DETAIL_HASH);
        await expect
          .poll(() =>
            server.requests.some(
              (request) =>
                request.method === "GET" &&
                request.pathname.endsWith(ROOT_AGENT_DETAIL_READ_PATH)
            )
          )
          .toBe(true);
      }
    );
  });

  test("with the drill-down key off the selected span names its component without a link", async () => {
    test.setTimeout(ARM_TIMEOUT_MS);

    await withCloudSessionDetail(
      {
        ...traceFlags(true),
        [AGENTS_NAV_FLAG_KEY]: true,
        [SESSION_TRACE_COMPONENT_DRILLDOWN_FLAG_KEY]: false,
      },
      async (page) => {
        const inspector = await selectRootSpan(page);
        await expect(
          inspector.getByText(ROOT_COMPONENT_KEY, { exact: true })
        ).toBeVisible();
        await expect(inspector.getByRole("link")).toHaveCount(0);
      }
    );
  });
});

function traceFlags(traceTabEnabled: boolean): Record<string, boolean> {
  return {
    [READ_SOURCE_BADGE_FLAG_KEY]: true,
    [SESSION_TRACE_TAB_FLAG_KEY]: traceTabEnabled,
  };
}

async function selectRootSpan(page: Page): Promise<Locator> {
  const chart = page
    .getByRole("list", { name: CHART_NAME })
    .locator("visible=true");
  await expect(chart).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
  await spanRow(chart, ROOT_COMPONENT_KEY).click();
  const inspector = page
    .getByRole("region", { name: `Span detail: ${ROOT_COMPONENT_KEY}` })
    .locator("visible=true");
  await expect(inspector).toBeVisible();
  return inspector;
}

function overviewHeading(page: Page): Locator {
  return page
    .getByRole("heading", { level: 2, name: OVERVIEW_HEADING })
    .locator("visible=true");
}

function readSourceBadge(page: Page): Locator {
  return page.getByTestId("read-source-badge");
}

function invocationRow(
  index: number,
  componentKey: string,
  kind: AgentComponentInvocationKind,
  parentExternalInvocationId?: string
): AgentComponentInvocationReadRow {
  return {
    id: `row-${index}`,
    externalInvocationId: `inv-${index}`,
    sessionId: CLOUD_SESSION_DETAIL_ID,
    externalSessionId: CLOUD_SESSION_DETAIL_ID,
    sourceSessionId: CLOUD_SESSION_DETAIL_ID,
    ...(parentExternalInvocationId === undefined
      ? {}
      : { parentExternalInvocationId }),
    kind,
    componentKey,
    relationship: AgentComponentInvocationRelationship.Direct,
    invokedAt: new Date(Date.UTC(2026, 8, 20, 9, index)).toISOString(),
    sequence: index,
    anchor: { kind: AgentComponentInvocationAnchorKind.Session },
    status: AgentComponentInvocationAttributionStatus.Matched,
    evidenceClass: AgentComponentInvocationEvidenceClass.TranscriptSnapshot,
  };
}

function treePage(): AgentComponentInvocationSessionTreePage {
  return {
    items: [
      invocationRow(
        0,
        ROOT_COMPONENT_KEY,
        AgentComponentInvocationKind.Command
      ),
      invocationRow(
        1,
        CHILD_COMPONENT_KEY,
        AgentComponentInvocationKind.Tool,
        "inv-0"
      ),
    ],
    total: 2,
  };
}

async function withCloudSessionDetail(
  flags: Record<string, boolean>,
  assertOn: (
    page: Page,
    server: AuthenticatedSessionDetailCloudServer
  ) => Promise<void>
): Promise<void> {
  const server = await startAuthenticatedSessionDetailCloudServer({
    invocationTree: treePage(),
  });
  const claudeHome = fs.mkdtempSync(
    path.join(os.tmpdir(), "iss-10737-claude-")
  );
  const codexHome = fs.mkdtempSync(path.join(os.tmpdir(), "iss-10737-codex-"));
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "iss-10737-udd-"));

  try {
    await initializeDesktopProfileSchema(userDataDir);
    await waitForBranchesSchema(userDataDir);

    const { page, pageErrors, cleanup } = await launchAuthenticatedDesktopApp({
      beforeLaunch: (launchUserDataDir) => {
        seedCloudSessionDetailProfile(launchUserDataDir, server.origin, flags);
      },
      cloudReadReadiness: drainedCloudReadReadiness(),
      env: {
        CLAUDE_HOME: claudeHome,
        CL_AUTH_API_ORIGIN: server.origin,
        CODEX_HOME: codexHome,
      },
      sameProcessSessionSeed: createAuthenticatedDesktopSessionRecord(),
      userDataDir,
    });

    try {
      await expect
        .poll(() =>
          page.evaluate(() => window.desktopApi.getDesktopAuthState())
        )
        .toMatchObject({
          organizationId: AUTHENTICATED_ORGANIZATION_ID,
          status: DesktopAuthStatus.Authenticated,
          userId: AUTHENTICATED_USER_ID,
        });

      await gotoHash(page, `/sessions/${CLOUD_SESSION_DETAIL_ID}?tab=trace`);

      await expect(readSourceBadge(page)).toBeVisible({
        timeout: MOUNT_TIMEOUT_MS,
      });

      await assertOn(page, server);

      expect(pageErrors).toEqual([]);
    } finally {
      await cleanup();
    }
  } finally {
    await server.close();
    fs.rmSync(claudeHome, { force: true, recursive: true });
    fs.rmSync(codexHome, { force: true, recursive: true });
    fs.rmSync(userDataDir, { force: true, recursive: true });
  }
}

function spanRow(chart: Locator, componentKey: string): Locator {
  return chart.getByRole("button", { name: componentKey });
}
