import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopAppPanel } from "../panels/desktop-app-panel";

vi.mock("../../components/settings/security-tab", () => ({
  SecurityTab: () => <div data-testid="security-block">security</div>,
}));
vi.mock("../../components/settings/relay-gateway-tab", () => ({
  RelayGatewayTab: () => <div data-testid="relay-block">relay</div>,
}));
vi.mock("../../components/settings/data-sync-tab", () => ({
  DataSyncTab: () => <div data-testid="data-sync-block">data sync</div>,
}));
vi.mock("../../components/settings/binary-paths-tab", () => ({
  BinaryPathsTab: () => <div data-testid="binary-paths-block">paths</div>,
}));

const getSettings = vi.fn();

beforeEach(() => {
  getSettings.mockReset();
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: { getSettings },
    writable: true,
  });
});

afterEach(() => {
  Reflect.deleteProperty(window, "desktopApi");
});

describe("DesktopAppPanel", () => {
  it("mounts the blocks that need the record once the read settles", async () => {
    getSettings.mockResolvedValue({ authMode: "enforced" });

    render(<DesktopAppPanel />);

    expect(await screen.findByTestId("security-block")).toBeTruthy();
    expect(screen.getByTestId("relay-block")).toBeTruthy();
  });

  it("withholds the record-backed blocks when the read is refused", async () => {
    getSettings.mockRejectedValue(new Error("main process refused"));

    render(<DesktopAppPanel />);

    await waitFor(() => {
      expect(screen.queryByTestId("security-block")).toBeNull();
    });
    expect(screen.queryByTestId("relay-block")).toBeNull();
  });

  it("keeps the blocks that need no record rendering through the failure", async () => {
    getSettings.mockRejectedValue(new Error("main process refused"));

    render(<DesktopAppPanel />);

    await waitFor(() => {
      expect(screen.queryByTestId("security-block")).toBeNull();
    });
    expect(screen.getByTestId("data-sync-block")).toBeTruthy();
    expect(screen.getByTestId("binary-paths-block")).toBeTruthy();
  });

  it("offers a retry that re-reads and recovers", async () => {
    getSettings
      .mockRejectedValueOnce(new Error("main process refused"))
      .mockResolvedValueOnce({ authMode: "enforced" });

    render(<DesktopAppPanel />);

    const retry = await screen.findByRole("button", { name: "Try again" });
    fireEvent.click(retry);

    expect(await screen.findByTestId("security-block")).toBeTruthy();
    expect(getSettings).toHaveBeenCalledTimes(2);
  });
});
