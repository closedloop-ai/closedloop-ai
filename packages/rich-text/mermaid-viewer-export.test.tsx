// @vitest-environment jsdom

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { MermaidViewer } from "./mermaid-viewer";

const mocks = vi.hoisted(() => ({
  exportPng: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("./mermaid-viewer-utils", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("./mermaid-viewer-utils")>();
  return { ...actual, exportPng: mocks.exportPng };
});

vi.mock("@repo/design-system/components/ui/sonner", () => ({
  toast: { error: mocks.toastError },
}));

const SVG = '<svg viewBox="0 0 120 80" width="120" height="80"><rect /></svg>';
const DOWNLOAD_BUTTON = /download/i;

Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.scrollIntoView ??= () => undefined;

class StubResizeObserver {
  observe() {
    return undefined;
  }
  unobserve() {
    return undefined;
  }
  disconnect() {
    return undefined;
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("ResizeObserver", StubResizeObserver);
  Object.defineProperty(SVGElement.prototype, "getScreenCTM", {
    configurable: true,
    value: () => null,
  });
  Object.defineProperty(SVGElement.prototype, "getBBox", {
    configurable: true,
    value: () => ({ height: 80, width: 120, x: 0, y: 0 }),
  });
  vi.spyOn(SVGElement.prototype, "getBoundingClientRect").mockReturnValue({
    bottom: 80,
    height: 80,
    left: 0,
    right: 120,
    toJSON: () => ({}),
    top: 0,
    width: 120,
    x: 0,
    y: 0,
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function openExportMenu() {
  render(<MermaidViewer onEdit={() => undefined} svg={SVG} />);
  const trigger = await screen.findByRole("button", { name: DOWNLOAD_BUTTON });
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
  return await screen.findByText("Download as PNG");
}

test("surfaces a toast when the PNG export rejects", async () => {
  mocks.exportPng.mockRejectedValueOnce(new Error("canvas tainted"));

  fireEvent.click(await openExportMenu());

  await waitFor(() => expect(mocks.exportPng).toHaveBeenCalled());
  await waitFor(() =>
    expect(mocks.toastError).toHaveBeenCalledWith(
      "Couldn't export the diagram as a PNG."
    )
  );
});

test("stays silent when the PNG export succeeds", async () => {
  mocks.exportPng.mockResolvedValueOnce(undefined);

  fireEvent.click(await openExportMenu());

  await waitFor(() => expect(mocks.exportPng).toHaveBeenCalled());
  expect(mocks.toastError).not.toHaveBeenCalled();
});
