import {
  type AgentComponentDetail,
  AgentComponentKind,
  ComponentResolvedState,
  type ComponentVersion,
  Harness,
  SourceType,
} from "@repo/api/src/types/agent-component";
import { ComponentScope } from "@repo/api/src/types/component-scope";
import { HARNESS_LABEL } from "@repo/api/src/utils/agent-component-reduce";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AgentComponentInstallDiskState,
  AgentComponentInstallFailure,
  type AgentComponentInstallInspectResult,
  type AgentComponentInstallTarget,
  type AgentComponentInstallWriteRequest,
  type AgentComponentInstallWriteResult,
} from "../../../../shared/agent-component-install-contract";
import { DesktopAuthStatus } from "../../../../shared/contracts";
import { DesktopAppCoreProvider } from "../../../shared-agent-sessions/desktop-app-core-provider";
import type { DesktopAuthState } from "../../../types/desktop-api";

const toastMocks = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("@closedloop-ai/design-system/components/ui/sonner", () => ({
  toast: toastMocks,
}));
vi.mock("../optimization-analytics-panel", () => ({
  OptimizationAnalyticsPanel: () => null,
}));
vi.mock("../../../navigation/detail-title-context", () => ({
  usePublishDetailTitle: () => undefined,
}));

import { AgentDetailView } from "../agent-detail-view";
import {
  INSTALL_CANCEL_LABEL,
  INSTALL_LABEL,
  INSTALL_OVERWRITE_DESCRIPTION,
  INSTALL_OVERWRITE_TITLE,
  INSTALL_SUCCESS_TOAST,
  installNewFileTitle,
} from "../definition-install-copy";

const SLUG = "subagent::reviewer";
const FORK_HASH = "a".repeat(64);
const OBSERVED_HASH = "b".repeat(64);
const CURRENT_HASH = "c".repeat(64);
const DISK_HASH = "d".repeat(64);
const DISK_TEXT = "Hand-edited reviewer body.";
const FORK_TEXT = "Forked reviewer body.";
const OBSERVED_TEXT = "Earlier reviewer body seen on disk.";
const CURRENT_TEXT = "Installed reviewer body.";
const USER_PATH = "/home/test/.claude/agents/reviewer.md";
const PROJECT_PATH = "/work/project/.claude/agents/reviewer.md";

const SIGNED_OUT: DesktopAuthState = {
  status: DesktopAuthStatus.SignedOut,
  userId: null,
  organizationId: null,
};

Element.prototype.scrollIntoView ??= () => undefined;

const originalDesktopApi = Object.getOwnPropertyDescriptor(
  window,
  "desktopApi"
);

function version(
  hash: string,
  content: string,
  overrides: Partial<ComponentVersion> = {}
): ComponentVersion {
  return {
    hash,
    source: "acme/repo",
    format: "md",
    createdAt: "2026-06-01T00:00:00.000Z",
    isCurrent: false,
    content,
    ...overrides,
  };
}

function makeDetail(): AgentComponentDetail {
  return {
    id: "uuid-install",
    slug: SLUG,
    name: "Reviewer",
    kind: AgentComponentKind.Subagent,
    sourceType: SourceType.Repo,
    source: "acme/repo",
    harness: Harness.Claude,
    invocations: 1,
    sessions: 1,
    locPerDollar: 1,
    trend: [1],
    collaborators: [],
    computeTargetIds: [],
    firstSeenAt: "2026-01-01T00:00:00.000Z",
    lastSeenAt: "2026-06-01T00:00:00.000Z",
    properties: { path: USER_PATH, format: "md" },
    prompt: CURRENT_TEXT,
    versions: [
      version(FORK_HASH, FORK_TEXT, {
        forkedFromHash: CURRENT_HASH,
        createdAt: "2026-08-01T00:00:00.000Z",
      }),
      version(OBSERVED_HASH, OBSERVED_TEXT, {
        createdAt: "2026-07-01T00:00:00.000Z",
      }),
      version(CURRENT_HASH, CURRENT_TEXT, { isCurrent: true }),
    ],
    resolvedState: ComponentResolvedState.Resolved,
    sessionsTab: [],
    sessionsTabTruncated: false,
    branchesTab: [],
    branchesTabTruncated: false,
    provenance: [],
    usageSessions: [],
    locDelta: null,
    successRate: null,
    successDelta: null,
    tokenEfficiencyDelta: null,
    efficiencyTrend: [],
    mergedPrs: null,
  };
}

function target(
  overrides: Partial<AgentComponentInstallTarget> = {}
): AgentComponentInstallTarget {
  return {
    path: USER_PATH,
    scope: ComponentScope.User,
    harness: Harness.Claude,
    projectPath: null,
    recorded: true,
    disk: AgentComponentInstallDiskState.Missing,
    diskHash: null,
    ...overrides,
  };
}

function installDesktopApi(targets: AgentComponentInstallTarget[]) {
  const inspectAgentComponentInstall = vi.fn(
    async (): Promise<AgentComponentInstallInspectResult> => ({
      ok: true,
      targets,
    })
  );
  const installAgentComponentRevision = vi.fn(
    async (
      request: AgentComponentInstallWriteRequest
    ): Promise<AgentComponentInstallWriteResult> => ({
      ok: true,
      path: request.targetPath,
    })
  );
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {
      getDesktopAuthState: vi.fn(() => Promise.resolve(SIGNED_OUT)),
      onDesktopAuthStateChanged: vi.fn(() => () => {}),
      db: {
        getAgentComponentDetail: vi.fn(async () => makeDetail()),
        inspectAgentComponentInstall,
        installAgentComponentRevision,
      },
    },
  });
  return { inspectAgentComponentInstall, installAgentComponentRevision };
}

function renderDetail(): void {
  const navigation = createMemoryNavigation({ orgSlug: "org-test" });
  render(
    <DesktopAppCoreProvider>
      <NavigationProvider adapter={navigation.adapter}>
        <AgentDetailView agentSlug={SLUG} backHref="#/agents" />
      </NavigationProvider>
    </DesktopAppCoreProvider>
  );
}

async function selectRevision(index: number): Promise<void> {
  fireEvent.click(await screen.findByRole("combobox"));
  const options = within(await screen.findByRole("listbox")).getAllByRole(
    "option"
  );
  const option = options[index];
  if (!option) {
    throw new Error(`no revision option at ${index}`);
  }
  fireEvent.click(option);
}

async function installButton(): Promise<HTMLButtonElement> {
  return await waitFor(() => {
    const button = screen.getByRole("button", { name: INSTALL_LABEL });
    if (!(button instanceof HTMLButtonElement) || button.disabled) {
      throw new Error("Install is not enabled yet");
    }
    return button;
  });
}

async function confirmDialog(): Promise<HTMLElement> {
  return await screen.findByRole("alertdialog");
}

function confirmInstall(dialog: HTMLElement): void {
  fireEvent.click(within(dialog).getByRole("button", { name: INSTALL_LABEL }));
}

afterEach(() => {
  cleanup();
  toastMocks.success.mockReset();
  toastMocks.error.mockReset();
  if (originalDesktopApi) {
    Object.defineProperty(window, "desktopApi", originalDesktopApi);
  } else {
    Reflect.deleteProperty(window, "desktopApi");
  }
});

describe("Install on the desktop Definition panel", () => {
  it.each([
    { label: "Current", index: 2, hash: CURRENT_HASH, content: CURRENT_TEXT },
    {
      label: "observed",
      index: 1,
      hash: OBSERVED_HASH,
      content: OBSERVED_TEXT,
    },
    { label: "fork", index: 0, hash: FORK_HASH, content: FORK_TEXT },
  ])(
    "confirms the $label revision's own text, then installs it where it is installed (R2, R3)",
    async ({ index, hash, content }) => {
      const bridge = installDesktopApi([target()]);
      renderDetail();
      await screen.findByRole("textbox", { name: "Definition" });
      if (index !== 2) {
        await selectRevision(index);
      }

      fireEvent.click(await installButton());
      const dialog = await confirmDialog();

      expect(within(dialog).getByRole("heading").textContent).toBe(
        installNewFileTitle(USER_PATH)
      );
      expect(within(dialog).getByText(content)).toBeTruthy();
      expect(bridge.inspectAgentComponentInstall).toHaveBeenLastCalledWith({
        kind: AgentComponentKind.Subagent,
        componentKey: "reviewer",
        harness: Harness.Claude,
        content,
        hash,
      });
      expect(bridge.installAgentComponentRevision).not.toHaveBeenCalled();

      confirmInstall(dialog);

      await waitFor(() =>
        expect(bridge.installAgentComponentRevision).toHaveBeenCalledWith({
          kind: AgentComponentKind.Subagent,
          componentKey: "reviewer",
          harness: Harness.Claude,
          content,
          hash,
          targetPath: USER_PATH,
          expectedDiskHash: null,
        })
      );
      await waitFor(() =>
        expect(toastMocks.success).toHaveBeenCalledWith(INSTALL_SUCCESS_TOAST)
      );
    }
  );

  it("titles a differing file as an overwrite and shows the diff, confirming against the bytes it saw (R4)", async () => {
    const bridge = installDesktopApi([
      target({
        disk: AgentComponentInstallDiskState.Differs,
        diskHash: DISK_HASH,
        diskContent: DISK_TEXT,
      }),
    ]);
    renderDetail();

    fireEvent.click(await installButton());
    const dialog = await confirmDialog();

    expect(within(dialog).getByRole("heading").textContent).toBe(
      INSTALL_OVERWRITE_TITLE
    );
    expect(
      within(dialog).getByText(INSTALL_OVERWRITE_DESCRIPTION)
    ).toBeTruthy();
    expect(within(dialog).getByText(USER_PATH)).toBeTruthy();
    const rows = within(dialog)
      .getAllByRole("row")
      .map((row) => row.textContent);
    expect(rows.some((row) => row?.includes(`-${DISK_TEXT}`))).toBe(true);
    expect(rows.some((row) => row?.includes(`+${CURRENT_TEXT}`))).toBe(true);
    expect(bridge.installAgentComponentRevision).not.toHaveBeenCalled();

    confirmInstall(dialog);

    await waitFor(() =>
      expect(bridge.installAgentComponentRevision).toHaveBeenCalledWith(
        expect.objectContaining({
          targetPath: USER_PATH,
          expectedDiskHash: DISK_HASH,
        })
      )
    );
  });

  it("reports a refused install through the shared mutation error toast, never as Installed", async () => {
    const bridge = installDesktopApi([target()]);
    bridge.installAgentComponentRevision.mockResolvedValueOnce({
      ok: false,
      reason: AgentComponentInstallFailure.DiskChanged,
    });
    renderDetail();

    fireEvent.click(await installButton());
    confirmInstall(await confirmDialog());

    await waitFor(() => expect(toastMocks.error).toHaveBeenCalledTimes(1));
    expect(toastMocks.success).not.toHaveBeenCalled();
  });

  it("writes nothing when the confirm is cancelled", async () => {
    const bridge = installDesktopApi([
      target({
        disk: AgentComponentInstallDiskState.Differs,
        diskHash: DISK_HASH,
        diskContent: DISK_TEXT,
      }),
    ]);
    renderDetail();

    fireEvent.click(await installButton());
    const dialog = await confirmDialog();
    fireEvent.click(
      within(dialog).getByRole("button", { name: INSTALL_CANCEL_LABEL })
    );

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(bridge.installAgentComponentRevision).not.toHaveBeenCalled();
    expect(toastMocks.success).not.toHaveBeenCalled();
  });

  it("still confirms, with the text, when the file already matches", async () => {
    const bridge = installDesktopApi([
      target({
        disk: AgentComponentInstallDiskState.Same,
        diskHash: CURRENT_HASH,
      }),
    ]);
    renderDetail();

    fireEvent.click(await installButton());
    const dialog = await confirmDialog();

    expect(within(dialog).getByRole("heading").textContent).toBe(
      installNewFileTitle(USER_PATH)
    );
    expect(within(dialog).getByText(CURRENT_TEXT)).toBeTruthy();
    expect(bridge.installAgentComponentRevision).not.toHaveBeenCalled();
    confirmInstall(dialog);
    await waitFor(() =>
      expect(bridge.installAgentComponentRevision).toHaveBeenCalledWith(
        expect.objectContaining({ expectedDiskHash: CURRENT_HASH })
      )
    );
  });

  it("offers the known locations when it is not installed on this machine (R3)", async () => {
    const bridge = installDesktopApi([
      target({ recorded: false }),
      target({
        recorded: false,
        path: PROJECT_PATH,
        scope: ComponentScope.Project,
        projectPath: "/work/project",
      }),
    ]);
    renderDetail();

    const trigger = await installButton();
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    const menu = await screen.findByRole("menu");
    const items = within(menu).getAllByRole("menuitem");
    expect(items.map((item) => item.textContent)).toEqual([
      `${ComponentScope.User} · ${HARNESS_LABEL[Harness.Claude]}${USER_PATH}`,
      `${ComponentScope.Project} · ${HARNESS_LABEL[Harness.Claude]}${PROJECT_PATH}`,
    ]);

    const projectItem = items[1];
    if (!projectItem) {
      throw new Error("the project location is not offered");
    }
    fireEvent.click(projectItem);
    const dialog = await confirmDialog();
    expect(within(dialog).getByRole("heading").textContent).toBe(
      installNewFileTitle(PROJECT_PATH)
    );
    expect(bridge.installAgentComponentRevision).not.toHaveBeenCalled();
    confirmInstall(dialog);

    await waitFor(() =>
      expect(bridge.installAgentComponentRevision).toHaveBeenCalledWith(
        expect.objectContaining({ targetPath: PROJECT_PATH })
      )
    );
  });

  it.each([
    AgentComponentInstallFailure.IncompleteRevision,
    AgentComponentInstallFailure.Unavailable,
  ])(
    "keeps Install enabled when the inspect is refused (%s), and a click shows the shared error toast and writes nothing",
    async (reason) => {
      const bridge = installDesktopApi([]);
      bridge.inspectAgentComponentInstall.mockResolvedValue({
        ok: false,
        reason,
      });
      renderDetail();

      fireEvent.click(await installButton());

      await waitFor(() => expect(toastMocks.error).toHaveBeenCalledTimes(1));
      expect(bridge.inspectAgentComponentInstall).toHaveBeenCalledTimes(2);
      expect(screen.queryByRole("alertdialog")).toBeNull();
      expect(bridge.installAgentComponentRevision).not.toHaveBeenCalled();
      expect(toastMocks.success).not.toHaveBeenCalled();
    }
  );

  it("shows the shared error toast and writes nothing when there is no location to install to", async () => {
    const bridge = installDesktopApi([]);
    renderDetail();

    fireEvent.click(await installButton());

    await waitFor(() => expect(toastMocks.error).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(bridge.installAgentComponentRevision).not.toHaveBeenCalled();
    expect(toastMocks.success).not.toHaveBeenCalled();
  });
});
