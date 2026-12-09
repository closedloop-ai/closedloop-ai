import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  installDesktopApi,
  renderDesktopApp,
  setupAppShellSuite,
} from "./app-shell-harness";

const AGENT_DETAIL_TESTID = "agent-detail";
const AGENT_DETAIL_HASH = "#/agents/reviewer-bot";

vi.mock("../components/UpdateBanner", () => ({
  UpdateBanner: () => null,
}));

vi.mock("../components/agents/agent-detail-view", () => ({
  AgentDetailView: ({
    agentSlug,
    backHref,
  }: {
    agentSlug: string;
    backHref: string;
  }) => (
    <div data-back-href={backHref} data-testid="agent-detail">
      {agentSlug}
    </div>
  ),
}));

describe("Agents detail route under its own gate", () => {
  setupAppShellSuite();

  it("renders the agent detail when both gates are open", async () => {
    installDesktopApi({ agentsNav: true, labsNav: true });

    renderDesktopApp(AGENT_DETAIL_HASH);

    const detail = await screen.findByTestId(AGENT_DETAIL_TESTID);
    expect(detail.textContent).toContain("reviewer-bot");
    expect(detail.getAttribute("data-back-href")).toBe("/agents");
    expect(screen.queryByText("Agents is turned off")).toBeNull();
  });

  it("withholds the agent detail when the per-item Agents gate is off", async () => {
    installDesktopApi({ agentsNav: false, labsNav: true });

    renderDesktopApp(AGENT_DETAIL_HASH);

    expect(await screen.findByText("Agents is turned off")).toBeDefined();
    expect(screen.queryByTestId(AGENT_DETAIL_TESTID)).toBeNull();
    expect(window.location.hash).toBe(AGENT_DETAIL_HASH);
    expect(
      screen.getByRole("link", { name: "Go to Dashboard" }).getAttribute("href")
    ).toBe("#/dashboard");
  });

  it("renders the agent detail with Labs off when Agents is enabled", async () => {
    installDesktopApi({ agentsNav: true, labsNav: false });

    renderDesktopApp(AGENT_DETAIL_HASH);

    const detail = await screen.findByTestId(AGENT_DETAIL_TESTID);
    expect(detail.textContent).toContain("reviewer-bot");
    expect(detail.getAttribute("data-back-href")).toBe("/agents");
    expect(screen.queryByText("Agents is turned off")).toBeNull();
    expect(window.location.hash).toBe(AGENT_DETAIL_HASH);
  });

  it("holds the agent detail while the flag snapshot is still in flight", async () => {
    let releaseFlags: (() => void) | undefined;
    installDesktopApi({
      agentsNav: true,
      flagsGate: new Promise<void>((resolve) => {
        releaseFlags = resolve;
      }),
      labsNav: true,
    });

    renderDesktopApp(AGENT_DETAIL_HASH);

    expect(
      await screen.findByRole("status", { name: "Loading Agents" })
    ).toBeDefined();
    expect(screen.queryByText("Agents is turned off")).toBeNull();
    expect(screen.queryByTestId(AGENT_DETAIL_TESTID)).toBeNull();

    releaseFlags?.();

    expect(await screen.findByTestId(AGENT_DETAIL_TESTID)).toBeDefined();
  });
});
