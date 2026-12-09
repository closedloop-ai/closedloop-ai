import { PrototypeBrowserFrame } from "@repo/app/shell/v2/components/prototypes-preview/components/prototype-browser-frame";
import {
  type Annotation,
  type AnnotationTarget,
  type PrototypeRow,
  people,
} from "@repo/app/shell/v2/components/prototypes-preview/mock";
import { previewDocumentForVersion } from "@repo/app/shell/v2/components/prototypes-preview/preview-document";
import { PrototypeStatus } from "@repo/app/shell/v2/components/prototypes-preview/prototype-status";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type FrameProps = ComponentProps<typeof PrototypeBrowserFrame>;
type Rect = { x: number; y: number; width: number; height: number };

const BRIDGE = "closedloop-prototype-bridge";
const HOST = "closedloop-prototype-host";
const PREVIEW_URL = "https://preview.example.test/p/demo";
const FRAME_TITLE = "Demo proto hosted preview";
const COMMENT_LABEL = "Annotation comment";
const OPEN_COMMENT_PATTERN = /Open comment/;

const RECT: Rect = { x: 40, y: 60, width: 100, height: 30 };

function makePrototype(): PrototypeRow {
  return {
    id: "demo",
    name: "Demo proto",
    description: "Demo description",
    owner: people.pascoe,
    collaborators: [],
    project: "Proj",
    tags: [],
    status: PrototypeStatus.Draft,
    version: 3,
    openComments: 0,
    updated: "now",
    updatedAt: 1,
    updatedBy: people.pascoe,
    previewUrl: PREVIEW_URL,
  };
}

function makeAnnotation(overrides: Partial<Annotation> = {}): Annotation {
  return {
    id: 1,
    displayNumber: 1,
    version: 3,
    author: people.ottilie,
    body: "First note",
    anchorId: "anchor-a",
    target: "Button A",
    selector: "button[data-anno-id='anchor-a']",
    route: "/home",
    createdAt: "now",
    ...overrides,
  };
}

function makeTarget(overrides: Partial<AnnotationTarget> = {}) {
  const target: AnnotationTarget = {
    anchorId: "anchor-a",
    target: "Button A",
    selector: "button[data-anno-id='anchor-a']",
    route: "/home",
    ...overrides,
  };
  return target;
}

function makeProps(overrides: Partial<FrameProps> = {}): FrameProps {
  return {
    prototype: makePrototype(),
    annotating: false,
    annotations: [],
    activeAnnotation: null,
    annotationNavigationRequest: 0,
    controls: <span>frame-controls</span>,
    version: 3,
    selectedTarget: null,
    onAddAnnotation: vi.fn(),
    onCloseActiveAnnotation: vi.fn(),
    onEditAnnotation: vi.fn(),
    onSelectTarget: vi.fn(),
    onActivate: vi.fn(),
    ...overrides,
  };
}

function getFrame() {
  const frame = screen.getByTitle(FRAME_TITLE);
  if (!(frame instanceof HTMLIFrameElement)) {
    throw new Error("expected iframe");
  }
  return frame;
}

function getFrameWindow(frame: HTMLIFrameElement) {
  const win = frame.contentWindow;
  if (!win) {
    throw new Error("iframe has no contentWindow");
  }
  return win;
}

function setup(overrides: Partial<FrameProps> = {}) {
  let props = makeProps(overrides);
  const view = render(<PrototypeBrowserFrame {...props} />);
  const frame = getFrame();
  const frameWindow = getFrameWindow(frame);
  const posted = vi
    .spyOn(frameWindow, "postMessage")
    .mockImplementation(() => undefined);
  vi.spyOn(HTMLIFrameElement.prototype, "contentWindow", "get").mockReturnValue(
    frameWindow
  );
  const update = (next: Partial<FrameProps>) => {
    props = { ...props, ...next };
    view.rerender(<PrototypeBrowserFrame {...props} />);
  };
  const send = (data: unknown, source: MessageEventSource | null = null) => {
    act(() => {
      globalThis.window.dispatchEvent(
        new MessageEvent("message", {
          data,
          source: source ?? frameWindow,
        })
      );
    });
  };
  const layout = (anchors: Record<string, Rect>, route = "/home") => {
    send({
      source: BRIDGE,
      type: "layout",
      route,
      anchors: Object.entries(anchors).map(([anchorId, rect]) => ({
        anchorId,
        rect,
      })),
    });
  };
  return {
    props,
    container: view.container,
    frame,
    posted,
    update,
    send,
    layout,
  };
}

function hostMessages(posted: ReturnType<typeof setup>["posted"]) {
  return posted.mock.calls.map((call) => call[0]);
}

function bridge(type: string, extra: Record<string, unknown> = {}) {
  return { source: BRIDGE, type, ...extra };
}

beforeEach(() => {
  vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(500);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("PrototypeBrowserFrame chrome", () => {
  it("renders the controls, the preview URL, and the iframe document", () => {
    setup();
    expect(screen.getByText("frame-controls")).toBeTruthy();
    expect(screen.getByText(PREVIEW_URL)).toBeTruthy();
    const frame = getFrame();
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
    const doc = frame.getAttribute("srcdoc") ?? "";
    expect(doc).toBe(
      previewDocumentForVersion(3)
        .replace("Hello, world.", "Demo proto")
        .replace(
          "A simple place to explore pages, versions, and review comments.",
          "Demo description"
        )
    );
  });

  it("appends the reported route to the URL unless it is /home", () => {
    const { layout } = setup();
    layout({}, "/about");
    expect(screen.getByText(`${PREVIEW_URL}/about`)).toBeTruthy();
    layout({}, "/home");
    expect(screen.getByText(PREVIEW_URL)).toBeTruthy();
  });

  it("updates the URL from a route message", () => {
    const { send } = setup();
    send(bridge("route", { route: "/contact" }));
    expect(screen.getByText(`${PREVIEW_URL}/contact`)).toBeTruthy();
  });
});

describe("PrototypeBrowserFrame host messages", () => {
  it("posts version and mode on iframe load", () => {
    const { frame, posted } = setup({ annotating: true, version: 3 });
    fireEvent.load(frame);
    expect(hostMessages(posted)).toEqual([
      { source: HOST, type: "version", version: 3, route: "/home" },
      { source: HOST, type: "mode", enabled: true },
    ]);
  });

  it("reposts the current route on load after navigation", () => {
    const { frame, posted, send } = setup();
    send(bridge("route", { route: "/about" }));
    fireEvent.load(frame);
    expect(hostMessages(posted)[0]).toEqual({
      source: HOST,
      type: "version",
      version: 3,
      route: "/about",
    });
  });

  it("posts the mode when annotating changes", () => {
    const { posted, update } = setup();
    update({ annotating: true });
    expect(hostMessages(posted)).toContainEqual({
      source: HOST,
      type: "mode",
      enabled: true,
    });
  });

  it("answers ready with version and mode, and no navigate without an active annotation", () => {
    const { posted, send } = setup({ annotating: true });
    send(bridge("ready"));
    expect(hostMessages(posted)).toEqual([
      { source: HOST, type: "version", version: 3 },
      { source: HOST, type: "mode", enabled: true },
    ]);
  });

  it("answers ready with a navigate to the active annotation", () => {
    const active = makeAnnotation({ id: 7, anchorId: "anchor-z", route: "/x" });
    const { posted, send } = setup({
      annotations: [active],
      activeAnnotation: 7,
    });
    posted.mockClear();
    send(bridge("ready"));
    expect(hostMessages(posted)).toEqual([
      { source: HOST, type: "version", version: 3 },
      { source: HOST, type: "mode", enabled: false },
      { source: HOST, type: "navigate", route: "/x", anchorId: "anchor-z" },
    ]);
  });

  it("navigates to the active annotation with the request id", () => {
    const active = makeAnnotation({ id: 7, anchorId: "anchor-z", route: "/x" });
    const { posted, update } = setup({ annotations: [active] });
    update({ activeAnnotation: 7, annotationNavigationRequest: 4 });
    expect(hostMessages(posted)).toContainEqual({
      source: HOST,
      type: "navigate",
      route: "/x",
      anchorId: "anchor-z",
      requestId: 4,
    });
  });

  it("does not navigate when no annotation is active", () => {
    const { posted, update } = setup({
      annotations: [makeAnnotation()],
    });
    update({ annotationNavigationRequest: 2 });
    expect(
      hostMessages(posted).filter((message) => message?.type === "navigate")
    ).toEqual([]);
  });

  it("posts the new version with the current route and clears markers on version change", () => {
    const { posted, update, layout, send } = setup({
      annotations: [makeAnnotation()],
    });
    send(bridge("route", { route: "/about" }));
    layout({ "anchor-a": RECT }, "/about");
    expect(screen.getByLabelText("Open comment 1 on Button A")).toBeTruthy();
    posted.mockClear();
    update({ version: 4 });
    expect(hostMessages(posted)).toContainEqual({
      source: HOST,
      type: "version",
      version: 4,
      route: "/about",
    });
    expect(screen.queryByLabelText("Open comment 1 on Button A")).toBeNull();
  });
});

describe("PrototypeBrowserFrame bridge filtering", () => {
  it("ignores messages from other windows", () => {
    const { send, props } = setup({ annotating: true });
    send(bridge("clear-selection"), globalThis.window);
    expect(props.onSelectTarget).not.toHaveBeenCalled();
  });

  it("ignores messages with a different source tag", () => {
    const { send, props } = setup({ annotating: true });
    send({ source: "something-else", type: "clear-selection" });
    expect(props.onSelectTarget).not.toHaveBeenCalled();
  });

  it("ignores messages without data", () => {
    const { send, props } = setup({ annotating: true });
    send(null);
    expect(props.onSelectTarget).not.toHaveBeenCalled();
  });

  it("ignores unknown bridge message types", () => {
    const { send, props, posted } = setup({ annotating: true });
    posted.mockClear();
    send(bridge("mystery"));
    expect(props.onSelectTarget).not.toHaveBeenCalled();
    expect(posted).not.toHaveBeenCalled();
  });

  it("clears the selected target on clear-selection", () => {
    const { send, props } = setup({ annotating: true });
    send(bridge("clear-selection"));
    expect(props.onSelectTarget).toHaveBeenCalledWith(null);
  });
});

describe("PrototypeBrowserFrame route handling", () => {
  it("closes the active annotation when the route leaves its route", () => {
    const active = makeAnnotation({ id: 2, route: "/home" });
    const { send, props } = setup({
      annotations: [active],
      activeAnnotation: 2,
    });
    send(bridge("route", { route: "/about" }));
    expect(props.onCloseActiveAnnotation).toHaveBeenCalledTimes(1);
  });

  it("keeps the active annotation when the route matches its route", () => {
    const active = makeAnnotation({ id: 2, route: "/home" });
    const { send, props } = setup({
      annotations: [active],
      activeAnnotation: 2,
    });
    send(bridge("route", { route: "/home" }));
    expect(props.onCloseActiveAnnotation).not.toHaveBeenCalled();
  });

  it("does not close anything on route change without an active annotation", () => {
    const { send, props } = setup({ annotations: [makeAnnotation()] });
    send(bridge("route", { route: "/about" }));
    expect(props.onCloseActiveAnnotation).not.toHaveBeenCalled();
  });
});

describe("PrototypeBrowserFrame selection and hover", () => {
  it("selects a hovered anchor on click while annotating and draws the composer", () => {
    const { send, update, props, container } = setup({ annotating: true });
    const anchor = { ...makeTarget(), rect: RECT };
    send(bridge("select", { anchor }));
    expect(props.onSelectTarget).toHaveBeenCalledWith(anchor);
    update({ selectedTarget: makeTarget() });
    expect(container.querySelector("[data-annotation-editor]")).toBeTruthy();
  });

  it("ignores select while not annotating", () => {
    const { send, props } = setup({ annotating: false });
    send(bridge("select", { anchor: { ...makeTarget(), rect: RECT } }));
    expect(props.onSelectTarget).not.toHaveBeenCalled();
  });

  it("deselects when select arrives with a target already selected", () => {
    const { send, props } = setup({
      annotating: true,
      selectedTarget: makeTarget(),
    });
    send(bridge("select", { anchor: { ...makeTarget(), rect: RECT } }));
    expect(props.onSelectTarget).toHaveBeenCalledTimes(1);
    expect(props.onSelectTarget).toHaveBeenCalledWith(null);
  });

  it("shows the composer and highlight for the selected target once its rect is known", () => {
    const { layout, container, props } = setup({
      annotating: true,
      selectedTarget: makeTarget(),
    });
    expect(container.querySelector("[data-annotation-editor]")).toBeNull();
    layout({ "anchor-a": RECT });
    expect(container.querySelector("[data-annotation-editor]")).toBeTruthy();
    const highlight = container.querySelector(".bg-primary\\/15");
    expect(highlight instanceof HTMLElement && highlight.style.left).toBe(
      "40px"
    );
    expect(highlight instanceof HTMLElement && highlight.style.width).toBe(
      "100px"
    );
    fireEvent.change(screen.getByLabelText(COMMENT_LABEL), {
      target: { value: "  New idea " },
    });
    fireEvent.keyDown(screen.getByLabelText(COMMENT_LABEL), { key: "Enter" });
    expect(props.onAddAnnotation).toHaveBeenCalledWith("New idea", undefined);
  });

  it("cancels the composer by deselecting the target", () => {
    const { layout, props } = setup({
      annotating: true,
      selectedTarget: makeTarget(),
    });
    layout({ "anchor-a": RECT });
    fireEvent.click(screen.getByLabelText("Show HTML editing"));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(props.onSelectTarget).toHaveBeenCalledWith(null);
  });

  it("outlines a hovered anchor while annotating with nothing selected", () => {
    const { send, container } = setup({ annotating: true });
    send(bridge("hover", { anchor: { ...makeTarget(), rect: RECT } }));
    const outline = container.querySelector(".bg-primary\\/10");
    expect(outline instanceof HTMLElement && outline.style.top).toBe("60px");
    expect(outline instanceof HTMLElement && outline.style.height).toBe("30px");
    send(bridge("hover", { anchor: null }));
    expect(container.querySelector(".bg-primary\\/10")).toBeNull();
  });

  it("ignores hover while not annotating", () => {
    const { send, container } = setup({ annotating: false });
    send(bridge("hover", { anchor: { ...makeTarget(), rect: RECT } }));
    expect(container.querySelector(".bg-primary\\/10")).toBeNull();
  });

  it("ignores hover while a target is selected", () => {
    const { send, container } = setup({
      annotating: true,
      selectedTarget: makeTarget({ anchorId: "other" }),
    });
    send(bridge("hover", { anchor: { ...makeTarget(), rect: RECT } }));
    expect(container.querySelector(".bg-primary\\/10")).toBeNull();
  });

  it("drops the hover outline when annotating turns off", () => {
    const { send, container, update } = setup({ annotating: true });
    send(bridge("hover", { anchor: { ...makeTarget(), rect: RECT } }));
    expect(container.querySelector(".bg-primary\\/10")).toBeTruthy();
    update({ annotating: false });
    expect(container.querySelector(".bg-primary\\/10")).toBeNull();
  });

  it("does not outline the hovered anchor when it is the selected one", () => {
    const { send, update, container } = setup({ annotating: true });
    send(bridge("hover", { anchor: { ...makeTarget(), rect: RECT } }));
    update({ selectedTarget: makeTarget() });
    expect(container.querySelector(".bg-primary\\/10")).toBeNull();
  });
});

describe("PrototypeBrowserFrame comment markers", () => {
  it("renders markers only for annotations whose anchor has a rect", () => {
    const { layout } = setup({
      annotations: [
        makeAnnotation(),
        makeAnnotation({ id: 2, displayNumber: 2, anchorId: "missing" }),
      ],
    });
    expect(screen.queryByLabelText("Open comment 1 on Button A")).toBeNull();
    layout({ "anchor-a": RECT });
    expect(screen.getByLabelText("Open comment 1 on Button A")).toBeTruthy();
    expect(
      screen.queryAllByRole("button", { name: OPEN_COMMENT_PATTERN })
    ).toHaveLength(1);
  });

  it("positions a marker at the anchor's top-right corner", () => {
    const { layout } = setup({ annotations: [makeAnnotation()] });
    layout({ "anchor-a": RECT });
    const marker = screen.getByLabelText("Open comment 1 on Button A");
    expect(marker.style.left).toBe("132px");
    expect(marker.style.top).toBe("52px");
    expect(marker.textContent).toBe("1");
  });

  it("clamps the marker inside the frame edges", () => {
    const { layout } = setup({ annotations: [makeAnnotation()] });
    layout({ "anchor-a": { x: 0, y: 0, width: 2, height: 2 } });
    const marker = screen.getByLabelText("Open comment 1 on Button A");
    expect(marker.style.left).toBe("4px");
    expect(marker.style.top).toBe("4px");
  });

  it("limits the marker's left to the iframe width minus 28", () => {
    const { layout } = setup({ annotations: [makeAnnotation()] });
    layout({ "anchor-a": { x: 900, y: 50, width: 100, height: 10 } });
    expect(screen.getByLabelText("Open comment 1 on Button A").style.left).toBe(
      "472px"
    );
  });

  it("stacks markers that share an anchor by 28px", () => {
    const { layout } = setup({
      annotations: [
        makeAnnotation(),
        makeAnnotation({ id: 2, displayNumber: 2 }),
        makeAnnotation({
          id: 3,
          displayNumber: 3,
          anchorId: "anchor-b",
          target: "B",
        }),
      ],
    });
    layout({ "anchor-a": RECT, "anchor-b": RECT });
    expect(screen.getByLabelText("Open comment 1 on Button A").style.top).toBe(
      "52px"
    );
    expect(screen.getByLabelText("Open comment 2 on Button A").style.top).toBe(
      "80px"
    );
    expect(screen.getByLabelText("Open comment 3 on B").style.top).toBe("52px");
  });

  it("marks only the active annotation's marker with the focus ring", () => {
    const { layout } = setup({
      annotations: [
        makeAnnotation(),
        makeAnnotation({ id: 2, displayNumber: 2 }),
      ],
      activeAnnotation: 2,
    });
    layout({ "anchor-a": RECT });
    expect(
      screen.getByLabelText("Open comment 2 on Button A").className
    ).toContain("ring-ring");
    expect(
      screen.getByLabelText("Open comment 1 on Button A").className
    ).not.toContain("ring-ring");
  });

  it("activates the annotation when its marker is clicked", () => {
    const { layout, props } = setup({
      annotations: [makeAnnotation({ id: 9 })],
    });
    layout({ "anchor-a": RECT });
    fireEvent.click(screen.getByLabelText("Open comment 1 on Button A"));
    expect(props.onActivate).toHaveBeenCalledWith(9);
  });
});

describe("PrototypeBrowserFrame thread popover", () => {
  it("shows the thread editor on marker hover and edits the annotation", () => {
    const { layout, props } = setup({
      annotations: [
        makeAnnotation({
          id: 5,
          body: "Old body",
          proposedChanges: { text: "Hi" },
        }),
      ],
    });
    layout({ "anchor-a": RECT });
    fireEvent.pointerEnter(screen.getByLabelText("Open comment 1 on Button A"));
    const textarea = screen.getByLabelText(COMMENT_LABEL);
    expect(textarea instanceof HTMLTextAreaElement && textarea.value).toBe(
      "Old body"
    );
    fireEvent.click(screen.getByLabelText("Show HTML editing"));
    fireEvent.change(screen.getByLabelText("Proposed font"), {
      target: { value: "Mono" },
    });
    fireEvent.change(textarea, { target: { value: "New body" } });
    fireEvent.click(
      screen.getByLabelText("Create anchored comment with HTML changes")
    );
    expect(props.onEditAnnotation).toHaveBeenCalledWith(5, "New body", {
      font: "Mono",
    });
    expect(props.onCloseActiveAnnotation).toHaveBeenCalledTimes(1);
    expect(screen.queryByLabelText(COMMENT_LABEL)).toBeNull();
  });

  it("seeds the thread editor from the annotation's proposed changes", () => {
    const { layout } = setup({
      annotations: [
        makeAnnotation({
          proposedChanges: { text: "Proposed", opacity: "0.2" },
        }),
      ],
    });
    layout({ "anchor-a": RECT });
    fireEvent.pointerEnter(screen.getByLabelText("Open comment 1 on Button A"));
    fireEvent.click(screen.getByLabelText("Show HTML editing"));
    expect(screen.getByDisplayValue("Proposed")).toBeTruthy();
    expect(screen.getByDisplayValue("0.2")).toBeTruthy();
  });

  it("shows the thread editor for the active annotation without hover", () => {
    const { layout } = setup({
      annotations: [makeAnnotation({ body: "Active body" })],
      activeAnnotation: 1,
    });
    layout({ "anchor-a": RECT });
    const textarea = screen.getByLabelText(COMMENT_LABEL);
    expect(textarea instanceof HTMLTextAreaElement && textarea.value).toBe(
      "Active body"
    );
  });

  it("prefers the active thread over a hovered one", () => {
    const { layout } = setup({
      annotations: [
        makeAnnotation({ body: "Active body" }),
        makeAnnotation({ id: 2, displayNumber: 2, body: "Hovered body" }),
      ],
      activeAnnotation: 1,
    });
    layout({ "anchor-a": RECT });
    fireEvent.pointerEnter(screen.getByLabelText("Open comment 2 on Button A"));
    expect(screen.queryByDisplayValue("Hovered body")).toBeNull();
    expect(screen.getByDisplayValue("Active body")).toBeTruthy();
  });

  it("hides the thread popover while a target is being composed", () => {
    const { layout, container } = setup({
      annotating: true,
      annotations: [makeAnnotation({ body: "Active body" })],
      activeAnnotation: 1,
      selectedTarget: makeTarget({ anchorId: "anchor-b" }),
    });
    layout({ "anchor-a": RECT, "anchor-b": RECT });
    expect(screen.queryByDisplayValue("Active body")).toBeNull();
    expect(container.querySelectorAll("[data-annotation-editor]")).toHaveLength(
      1
    );
  });

  it("cancels the thread editor by closing the active annotation", () => {
    const { layout, props } = setup({
      annotations: [makeAnnotation()],
      activeAnnotation: 1,
    });
    layout({ "anchor-a": RECT });
    fireEvent.click(screen.getByLabelText("Show HTML editing"));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(props.onCloseActiveAnnotation).toHaveBeenCalledTimes(1);
    expect(props.onEditAnnotation).not.toHaveBeenCalled();
  });

  it("closes the hover popover 120ms after the pointer leaves the marker", () => {
    vi.useFakeTimers();
    const { layout } = setup({
      annotations: [makeAnnotation({ body: "Hover me" })],
    });
    layout({ "anchor-a": RECT });
    const marker = screen.getByLabelText("Open comment 1 on Button A");
    fireEvent.pointerEnter(marker);
    expect(screen.getByDisplayValue("Hover me")).toBeTruthy();
    fireEvent.pointerLeave(marker);
    act(() => {
      vi.advanceTimersByTime(119);
    });
    expect(screen.getByDisplayValue("Hover me")).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByDisplayValue("Hover me")).toBeNull();
  });

  it("keeps the popover open when the pointer re-enters before the timer fires", () => {
    vi.useFakeTimers();
    const { layout } = setup({
      annotations: [makeAnnotation({ body: "Hover me" })],
    });
    layout({ "anchor-a": RECT });
    const marker = screen.getByLabelText("Open comment 1 on Button A");
    fireEvent.pointerEnter(marker);
    fireEvent.pointerLeave(marker);
    act(() => {
      vi.advanceTimersByTime(60);
    });
    fireEvent.pointerEnter(marker);
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(screen.getByDisplayValue("Hover me")).toBeTruthy();
  });

  it("restarts the close timer when the pointer leaves twice", () => {
    vi.useFakeTimers();
    const { layout } = setup({
      annotations: [makeAnnotation({ body: "Hover me" })],
    });
    layout({ "anchor-a": RECT });
    const marker = screen.getByLabelText("Open comment 1 on Button A");
    fireEvent.pointerEnter(marker);
    fireEvent.pointerLeave(marker);
    act(() => {
      vi.advanceTimersByTime(100);
    });
    fireEvent.pointerLeave(marker);
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(screen.getByDisplayValue("Hover me")).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(20);
    });
    expect(screen.queryByDisplayValue("Hover me")).toBeNull();
  });

  it("closes the hover popover when its marker is clicked", () => {
    const { layout } = setup({
      annotations: [makeAnnotation({ body: "Hover me" })],
    });
    layout({ "anchor-a": RECT });
    const marker = screen.getByLabelText("Open comment 1 on Button A");
    fireEvent.pointerEnter(marker);
    expect(screen.getByDisplayValue("Hover me")).toBeTruthy();
    fireEvent.click(marker);
    expect(screen.queryByDisplayValue("Hover me")).toBeNull();
  });

  it("closes the hover popover when its editor is cancelled", () => {
    const { layout, props } = setup({
      annotations: [makeAnnotation({ body: "Hover me" })],
    });
    layout({ "anchor-a": RECT });
    fireEvent.pointerEnter(screen.getByLabelText("Open comment 1 on Button A"));
    fireEvent.click(screen.getByLabelText("Show HTML editing"));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByDisplayValue("Hover me")).toBeNull();
    expect(props.onCloseActiveAnnotation).toHaveBeenCalledTimes(1);
  });
});
