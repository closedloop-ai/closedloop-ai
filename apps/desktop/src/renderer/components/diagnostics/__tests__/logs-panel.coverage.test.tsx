import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LogsPanel } from "../LogsPanel";

type LogsApi = {
  getLogs: ReturnType<typeof vi.fn>;
  getLogFilePath: ReturnType<typeof vi.fn>;
  clearLogs: ReturnType<typeof vi.fn>;
  openLogFile: ReturnType<typeof vi.fn>;
};

const originalDesktopApi = Object.getOwnPropertyDescriptor(
  window,
  "desktopApi"
);

function installLogsApi(overrides: Partial<LogsApi> = {}): LogsApi {
  const api: LogsApi = {
    getLogs: vi.fn(async () => []),
    getLogFilePath: vi.fn(async () => ""),
    clearLogs: vi.fn(async () => undefined),
    openLogFile: vi.fn(async () => ({ ok: true })),
    ...overrides,
  };
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: api,
  });
  return api;
}

afterEach(() => {
  vi.useRealTimers();
  if (originalDesktopApi) {
    Object.defineProperty(window, "desktopApi", originalDesktopApi);
  } else {
    Reflect.deleteProperty(window, "desktopApi");
  }
});

describe("LogsPanel — a rejection arriving after cancellation is dropped", () => {
  it("never commits an error for a getLogs read that rejects after Pause cancelled its token", async () => {
    let rejectRead: ((reason: unknown) => void) | undefined;
    const api = installLogsApi({
      getLogs: vi.fn(
        () =>
          new Promise((_resolve, reject) => {
            rejectRead = reject;
          })
      ),
    });
    render(<LogsPanel />);
    expect(screen.getByText("Loading logs...")).toBeTruthy();
    expect(api.getLogs).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByText("Pause"));

    await act(async () => {
      rejectRead?.(new Error("too late"));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.queryByRole("alert")).toBeNull();
  });
});
