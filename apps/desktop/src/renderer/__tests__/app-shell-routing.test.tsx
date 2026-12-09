import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { RendererReadyPhase } from "../../shared/renderer-ready-phase";
import { DETAIL_FALLBACK_LABELS } from "../components/route-fallbacks";
import { BRANCH_DETAIL_PLACEHOLDER_LABEL } from "../navigation/breadcrumb-model";
import { pageTitleForNav } from "../navigation/nav-config";
import { NavId } from "../navigation/route-table";
import {
  findTopbarCurrentPage,
  installDesktopApi,
  renderDesktopApp,
  setupAppShellSuite,
} from "./app-shell-harness";

const LABS_SECTION_LABEL = "Labs";
const LOAD_INSIGHTS = "Load insights";

function NativePageMarker({ id }: { id: string }) {
  return <div data-testid={`native-route:${id}`}>{id}</div>;
}

vi.mock("../components/UpdateBanner", () => ({
  UpdateBanner: () => null,
}));
vi.mock("../settings-v2/desktop-settings-modal", () => ({
  DesktopSettingsModal: () => (
    <div data-testid="native-route:settings">settings</div>
  ),
}));
vi.mock("../components/diagnostics/diagnostics-view", () => ({
  DiagnosticsView: () => <NativePageMarker id="diagnostics" />,
}));
vi.mock("../components/branches/branch-detail-view", () => ({
  BranchDetailView: ({
    branchId,
    backHref,
  }: {
    branchId: string;
    backHref: string;
  }) => (
    <div data-back-href={backHref} data-testid="branch-detail">
      {branchId}
    </div>
  ),
}));

describe("App shell routing and the Labs gate", () => {
  setupAppShellSuite();

  it("announces navigation readiness after installing the route listener", async () => {
    const addEventListener = vi.spyOn(window, "addEventListener");
    const { notifyRendererReady } = installDesktopApi();

    await renderDesktopApp("");

    const listenerCall = addEventListener.mock.calls.findIndex(
      ([event]) => event === "desktop:navigate-tab"
    );
    const listenerOrder =
      addEventListener.mock.invocationCallOrder[listenerCall];
    const notificationOrder = notifyRendererReady.mock.invocationCallOrder[0];
    addEventListener.mockRestore();
    expect(listenerCall).toBeGreaterThanOrEqual(0);
    expect(notifyRendererReady).toHaveBeenCalledWith(
      RendererReadyPhase.NavigationReady
    );
    expect(listenerOrder).toBeLessThan(notificationOrder);
  });

  it("keeps ungated desktop-only native routes reachable from the shell", async () => {
    await renderDesktopApp("");

    const nativeRoutes = ["diagnostics", "settings"] as const;

    for (const id of nativeRoutes) {
      window.location.hash = `#/${id}`;
      expect(await screen.findByTestId(`native-route:${id}`)).toBeDefined();
    }
  });

  it("redirects legacy packs-lab routes (/tools, /subagents, /skills) to the Agents workspace", async () => {
    await renderDesktopApp("");

    for (const legacyPath of ["/tools", "/subagents", "/skills"]) {
      window.location.hash = `#${legacyPath}`;
      await waitFor(() => expect(window.location.hash).toBe(`#${legacyPath}`));
    }

    expect(window.desktopApi.db.getWorkflowData).not.toHaveBeenCalled();
    expect(window.desktopApi.db.getTools).not.toHaveBeenCalled();
    expect(window.desktopApi.db.getSubAgents).not.toHaveBeenCalled();
  });

  it("answers a gated-off Labs deep link with an in-shell turned-off panel that names it", async () => {
    installDesktopApi({ labsNav: false });

    await renderDesktopApp("#/insights");

    expect(await screen.findByText("Insights is turned off")).toBeDefined();
    expect(screen.queryByRole("button", { name: LOAD_INSIGHTS })).toBeNull();
    expect(window.location.hash).toBe("#/insights");
    expect(await findTopbarCurrentPage("Insights")).toBeDefined();
    expect(
      screen.getByRole("link", { name: "Go to Dashboard" }).getAttribute("href")
    ).toBe("#/dashboard");
    expect(
      screen.queryByRole("button", { name: LABS_SECTION_LABEL })
    ).toBeNull();
    expect(
      screen.queryByRole("link", { name: pageTitleForNav(NavId.Insights) })
    ).toBeNull();
  });

  it("holds a Labs deep link while the flag snapshot is in flight instead of declaring it off", async () => {
    let releaseFlags: (() => void) | undefined;
    installDesktopApi({
      flagsGate: new Promise<void>((resolve) => {
        releaseFlags = resolve;
      }),
      labsNav: true,
    });

    await renderDesktopApp("#/insights");

    expect(
      await screen.findByRole("status", { name: "Loading Insights" })
    ).toBeDefined();
    expect(screen.queryByText("Insights is turned off")).toBeNull();
    expect(screen.queryByRole("button", { name: LOAD_INSIGHTS })).toBeNull();
    expect(window.desktopApi.agentSessionsApi.pageData).not.toHaveBeenCalled();
    expect(window.location.hash).toBe("#/insights");

    releaseFlags?.();

    expect(
      await screen.findByRole("button", { name: LOAD_INSIGHTS })
    ).toBeDefined();
    expect(
      screen.queryByRole("status", { name: "Loading Insights" })
    ).toBeNull();
    expect(screen.queryByText("Insights is turned off")).toBeNull();
  });

  it("restores the Labs section and its destinations when the gate is on", async () => {
    installDesktopApi({ labsNav: true });

    await renderDesktopApp("#/insights");

    expect(
      await screen.findByRole("button", { name: LOAD_INSIGHTS })
    ).toBeDefined();

    const labsToggle = screen.getByRole("button", { name: LABS_SECTION_LABEL });
    expect(labsToggle).toBeDefined();
    fireEvent.click(labsToggle);
    expect(await screen.findByRole("link", { name: "Insights" })).toBeDefined();
  });

  it("opens Settings for a hash carrying a legacy ?tab=", async () => {
    await renderDesktopApp("#/settings?tab=labs");

    expect(await screen.findByTestId("native-route:settings")).toBeDefined();
  });

  it("opens Settings for a plain hash carrying no ?tab=", async () => {
    await renderDesktopApp("#/settings");

    expect(await screen.findByTestId("native-route:settings")).toBeDefined();
  });

  it.each([
    ["#/settings/account", "tab=account"],
    ["#/settings/security", "panel=desktop-app"],
    ["#/settings/relay-gateway", "panel=desktop-app"],
    ["#/settings/cli-tools", "panel=desktop-app"],
  ])("normalizes %s onto the canonical Settings route", async (hash, query) => {
    await renderDesktopApp(hash);

    expect(await screen.findByTestId("native-route:settings")).toBeDefined();
    expect(window.location.hash).toBe(`#/settings?${query}`);
  });

  it("routes #/branches/:id to the branch detail view", async () => {
    await renderDesktopApp("#/branches/b-1");

    const detail = await screen.findByTestId("branch-detail");
    expect(detail.textContent).toContain("b-1");
    expect(detail.getAttribute("data-back-href")).toBe("/branches");

    const breadcrumb = screen.getByRole("navigation", { name: "breadcrumb" });
    const branchesCrumb = within(breadcrumb).getByRole("link", {
      name: "Branches",
    });
    expect(branchesCrumb.getAttribute("href")).toBe("#/branches");
    const currentPage = within(breadcrumb).getByLabelText(
      DETAIL_FALLBACK_LABELS.branch
    );
    expect(currentPage.getAttribute("aria-current")).toBe("page");
    expect(
      within(breadcrumb).queryByText(BRANCH_DETAIL_PLACEHOLDER_LABEL)
    ).toBeNull();
  });

  it("returns from branch detail to the last visited (filtered) Branches list href", async () => {
    await renderDesktopApp("#/branches?owner=Grace");

    window.location.hash = "#/branches/b-1";

    const detail = await screen.findByTestId("branch-detail");
    expect(detail.getAttribute("data-back-href")).toBe("/branches?owner=Grace");

    const breadcrumb = screen.getByRole("navigation", { name: "breadcrumb" });
    const branchesCrumb = within(breadcrumb).getByRole("link", {
      name: "Branches",
    });
    expect(branchesCrumb.getAttribute("href")).toBe("#/branches?owner=Grace");
  });

  it("renders a linked Sessions breadcrumb with the session name on the session detail page", async () => {
    await renderDesktopApp("#/sessions/s-active");

    expect(await findTopbarCurrentPage("Shell Active Session")).toBeDefined();

    const breadcrumb = screen.getByRole("navigation", { name: "breadcrumb" });
    const sessionsCrumb = within(breadcrumb).getByRole("link", {
      name: "Sessions",
    });
    expect(sessionsCrumb.getAttribute("href")).toBe("#/sessions");

    fireEvent.click(sessionsCrumb);
    await waitFor(() => expect(window.location.hash).toBe("#/sessions"));
    expect(await findTopbarCurrentPage("Sessions")).toBeDefined();
  });
});
