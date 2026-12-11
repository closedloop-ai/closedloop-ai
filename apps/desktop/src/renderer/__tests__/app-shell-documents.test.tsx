import { withProjectNavOrigin } from "@repo/app/shared/lib/nav-project-origin";
import { act, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { navEntryFor } from "../navigation/nav-config";
import { NavId } from "../navigation/route-table";
import {
  findTopbarCurrentPage,
  installDesktopApi,
  renderDesktopApp,
  setupAppShellSuite,
} from "./app-shell-harness";

vi.mock("../components/UpdateBanner", () => ({ UpdateBanner: () => null }));
vi.mock("../components/layout/Sidebar", () => ({
  Sidebar: ({ activeNav }: { activeNav: string | null }) => (
    <div data-testid="sidebar-active-nav">{activeNav}</div>
  ),
}));
vi.mock("../components/documents/documents-view", () => ({
  DocumentsView: () => <div>Native shared Documents list</div>,
}));
vi.mock("../components/issues/issues-view", () => ({
  IssuesView: () => <div>Native shared Issues list</div>,
}));
vi.mock("../components/documents/desktop-document-detail-view", () => ({
  DesktopDocumentDetailView: ({ slug }: { slug: string }) => (
    <div data-testid="native-document-detail">{slug}</div>
  ),
}));
describe("document routes in the native shell", () => {
  setupAppShellSuite();
  it("mounts Documents without feature flag assignments", async () => {
    installDesktopApi({ assignmentFlags: DOCUMENTS_ON });
    renderDesktopApp("#/documents");
    expect(
      await screen.findByText("Native shared Documents list")
    ).toBeDefined();
    expect(await findTopbarCurrentPage("Documents")).toBeDefined();
  });
  it("mounts the shared editor host and returns to the list", async () => {
    installDesktopApi({ assignmentFlags: DOCUMENTS_ON });
    const { navigation } = renderDesktopApp("#/documents?page=2");
    await screen.findByText("Native shared Documents list");
    act(() =>
      navigation.adapter
        .useNavigationActions()
        .navigate("/documents/record-1?tab=activity&version=2")
    );
    expect(
      (await screen.findByTestId("native-document-detail")).textContent
    ).toBe("record-1");
    expect(navigation.getHref()).toBe(
      "/documents/record-1?tab=activity&version=2"
    );
    act(() => navigation.adapter.useNavigationActions().back());
    expect(navigation.getHref()).toBe("/documents?page=2");
    expect(
      await screen.findByText("Native shared Documents list")
    ).toBeDefined();
  });
  it("renders Documents with the Labs container closed", async () => {
    installDesktopApi({ assignmentFlags: DOCUMENTS_ON, labsNav: false });
    renderDesktopApp("#/documents");
    expect(
      await screen.findByText("Native shared Documents list")
    ).toBeDefined();
  });
  it("mounts Issues without feature flag assignments", async () => {
    installDesktopApi({ assignmentFlags: {} });
    renderDesktopApp("#/issues");
    expect(await screen.findByText("Native shared Issues list")).toBeDefined();
    expect(
      await findTopbarCurrentPage(navEntryFor(NavId.Issues)?.label ?? "")
    ).toBeDefined();
  });
  it("opens a legacy issue deep link under Issues without flag assignments", async () => {
    installDesktopApi({ assignmentFlags: DOCUMENTS_ON });
    renderDesktopApp("#/issues/ISS-1");
    expect(
      (await screen.findByTestId("native-document-detail")).textContent
    ).toBe("ISS-1");
    await waitFor(() =>
      expect(screen.getByTestId("sidebar-active-nav").textContent).toBe(
        NavId.Issues
      )
    );
    expect(
      within(screen.getByRole("navigation", { name: "breadcrumb" })).getByRole(
        "link",
        { name: navEntryFor(NavId.Issues)?.label }
      )
    ).toBeDefined();
  });
  it("opens an issue at /documents/:slug without Documents flag assignments", async () => {
    installDesktopApi({ assignmentFlags: DOCUMENTS_ON });
    renderDesktopApp("#/documents/ISS-1");
    expect(
      (await screen.findByTestId("native-document-detail")).textContent
    ).toContain("ISS-1");
  });
  it("highlights Issues for an issue detail with no flag assignment", async () => {
    installDesktopApi({ assignmentFlags: DOCUMENTS_ON });
    renderDesktopApp("#/documents/ISS-1");
    expect(
      (await screen.findByTestId("native-document-detail")).textContent
    ).toContain("ISS-1");
    await waitFor(() =>
      expect(screen.getByTestId("sidebar-active-nav").textContent).toBe(
        NavId.Issues
      )
    );
    expect(
      within(screen.getByRole("navigation", { name: "breadcrumb" })).getByRole(
        "link",
        { name: navEntryFor(NavId.Issues)?.label }
      )
    ).toBeDefined();
  });
  it("ISS-14520: selects no nav row for an issue opened from a project", async () => {
    installDesktopApi({ assignmentFlags: DOCUMENTS_ON });
    renderDesktopApp(
      `#${withProjectNavOrigin("/documents/ISS-1", {
        teamId: "team-1",
        projectId: "project-1",
      })}`
    );
    expect(
      (await screen.findByTestId("native-document-detail")).textContent
    ).toContain("ISS-1");
    expect(screen.getByTestId("sidebar-active-nav").textContent).toBe("");
  });
  it("opens a document deep link without a Documents flag", async () => {
    installDesktopApi({ labsNav: true });
    renderDesktopApp("#/documents/DOC-1?tab=sessions");
    expect(await screen.findByTestId("native-document-detail")).toBeDefined();
  });
});

const DOCUMENTS_ON = {};
