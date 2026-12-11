import { PrototypeDetail } from "@repo/app/shell/v2/components/prototypes-preview/components/prototype-detail";
import {
  initialAnnotations,
  type PrototypeRow,
  people,
  prototypes,
  prototypeVersions,
} from "@repo/app/shell/v2/components/prototypes-preview/mock";
import { PrototypeStatus } from "@repo/app/shell/v2/components/prototypes-preview/prototype-status";
import { Tabs } from "@repo/design-system/components/ui/tabs";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const BRIDGE = "closedloop-prototype-bridge";
const HOST = "closedloop-prototype-host";
const RECT = { x: 40, y: 60, width: 100, height: 30 };
const COMMENT_LABEL = "Annotation comment";
const RAIL_TITLE = "Prototype comments";
const VERSION_SELECT = "Prototype version";

const branchesPrototype = findPrototype("branches-v2");
const singleVersionPrototype: PrototypeRow = {
  ...findPrototype("document-comments"),
  status: PrototypeStatus.InProgress,
};

const v8Annotations = initialAnnotations.filter(
  (annotation) => annotation.version === 8
);
const v7Annotations = initialAnnotations.filter(
  (annotation) => annotation.version === 7
);

function findPrototype(id: string): PrototypeRow {
  const found = prototypes.find((item) => item.id === id);
  if (!found) {
    throw new Error(`missing prototype ${id}`);
  }
  return found;
}

type Handlers = {
  onCommentsOpenChange: ReturnType<typeof vi.fn<(open: boolean) => void>>;
  onPrototypeChange: ReturnType<
    typeof vi.fn<(prototype: PrototypeRow) => void>
  >;
  onPreviewRequested: ReturnType<typeof vi.fn<() => void>>;
};

type SetupOptions = {
  prototype?: PrototypeRow;
  commentsOpen?: boolean;
  artifactOnly?: boolean;
  showCommentsRail?: boolean;
};

function setup(options: SetupOptions = {}) {
  const handlers: Handlers = {
    onCommentsOpenChange: vi.fn<(open: boolean) => void>(),
    onPrototypeChange: vi.fn<(prototype: PrototypeRow) => void>(),
    onPreviewRequested: vi.fn<() => void>(),
  };
  const artifactOnly = options.artifactOnly ?? true;
  const detail = (
    <PrototypeDetail
      artifactOnly={artifactOnly}
      commentsOpen={options.commentsOpen ?? true}
      onCommentsOpenChange={handlers.onCommentsOpenChange}
      onPreviewRequested={handlers.onPreviewRequested}
      onPrototypeChange={handlers.onPrototypeChange}
      prototype={options.prototype ?? branchesPrototype}
      showCommentsRail={options.showCommentsRail}
    />
  );
  const view = render(
    artifactOnly ? detail : <Tabs defaultValue="preview">{detail}</Tabs>
  );
  const frame = getFrame();
  const frameWindow = frame.contentWindow;
  if (!frameWindow) {
    throw new Error("iframe has no contentWindow");
  }
  const posted = vi
    .spyOn(frameWindow, "postMessage")
    .mockImplementation(() => undefined);
  vi.spyOn(HTMLIFrameElement.prototype, "contentWindow", "get").mockReturnValue(
    frameWindow
  );
  const send = (data: unknown) => {
    act(() => {
      globalThis.window.dispatchEvent(
        new MessageEvent("message", { data, source: frameWindow })
      );
    });
  };
  const layout = (anchorIds: string[]) => {
    send({
      source: BRIDGE,
      type: "layout",
      route: "/home",
      anchors: anchorIds.map((anchorId) => ({ anchorId, rect: RECT })),
    });
  };
  return { ...handlers, view, posted, send, layout };
}

function getFrame() {
  const frame = document.querySelector("iframe");
  if (!frame) {
    throw new Error("expected iframe");
  }
  return frame;
}

function rail() {
  return within(screen.getByRole("complementary", { hidden: true }));
}

function threadCard(commentId: number) {
  const card = document.querySelector(`[data-comment-id="${commentId}"]`);
  if (!(card instanceof HTMLElement)) {
    throw new Error(`missing thread ${commentId}`);
  }
  return card;
}

function selectComposerTarget(send: ReturnType<typeof setup>["send"]) {
  send({
    source: BRIDGE,
    type: "select",
    anchor: {
      anchorId: "new-anchor",
      target: "New thing",
      selector: "div[data-anno-id='new-anchor']",
      route: "/home",
      rect: RECT,
    },
  });
}

function modeRadio(name: string) {
  return screen.getByRole("radio", { name });
}

beforeEach(() => {
  vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(500);
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("PrototypeDetail layout", () => {
  it("renders the comments rail with the version's thread counts in artifact-only mode", () => {
    setup();
    expect(screen.getByText(RAIL_TITLE)).toBeTruthy();
    expect(rail().getByText("2/2")).toBeTruthy();
    expect(
      rail().getByText("Can we make the primary action more prominent?")
    ).toBeTruthy();
    expect(screen.queryByText("Version history")).toBeNull();
  });

  it("omits the comments rail when showCommentsRail is false", () => {
    setup({ showCommentsRail: false });
    expect(screen.queryByText(RAIL_TITLE)).toBeNull();
    expect(screen.getByTitle("Hello world app hosted preview")).toBeTruthy();
  });

  it("hides the rail when comments are closed", () => {
    setup({ commentsOpen: false });
    expect(
      screen.getByRole("complementary", { hidden: true }).className
    ).toContain("hidden");
  });

  it("renders both tab panels outside artifact-only mode", () => {
    setup({ artifactOnly: false });
    expect(screen.getByText(RAIL_TITLE)).toBeTruthy();
    expect(screen.getByText("Version history")).toBeTruthy();
  });

  it("links to the hosted preview in a new tab", () => {
    setup();
    const link = screen.getByLabelText("Open hosted preview");
    expect(link.getAttribute("href")).toBe(branchesPrototype.previewUrl);
    expect(link.getAttribute("target")).toBe("_blank");
  });
});

describe("PrototypeDetail versions", () => {
  it("offers the full version history for the branches prototype", async () => {
    setup();
    await userEvent.click(screen.getByLabelText(VERSION_SELECT));
    const options = screen.getAllByRole("option").map((o) => o.textContent);
    expect(options).toEqual(prototypeVersions.map((item) => item.label));
  });

  it("offers a single current version for any other prototype", async () => {
    setup({ prototype: singleVersionPrototype });
    await userEvent.click(screen.getByLabelText(VERSION_SELECT));
    const options = screen.getAllByRole("option").map((o) => o.textContent);
    expect(options).toEqual([`v${singleVersionPrototype.version}`]);
  });

  it("switches the rail to the picked version and leaves comment mode", async () => {
    setup();
    fireEvent.click(modeRadio("Comment"));
    expect(modeRadio("Comment").getAttribute("aria-checked")).toBe("true");
    await userEvent.click(screen.getByLabelText(VERSION_SELECT));
    await userEvent.click(screen.getByRole("option", { name: "v7" }));
    expect(rail().getByText("1/1")).toBeTruthy();
    expect(rail().getByText(v7Annotations[0]?.body ?? "")).toBeTruthy();
    expect(modeRadio("Preview").getAttribute("aria-checked")).toBe("true");
  });

  it("opens an older version's preview from the details tab", () => {
    const { onPreviewRequested } = setup({ artifactOnly: false });
    const previewButtons = screen.getAllByRole("button", {
      name: "Open preview",
    });
    expect(previewButtons).toHaveLength(prototypeVersions.length - 1);
    fireEvent.click(previewButtons[0] as HTMLElement);
    expect(onPreviewRequested).toHaveBeenCalledTimes(1);
    expect(rail().getByText("1/1")).toBeTruthy();
    expect(screen.getByLabelText(VERSION_SELECT).textContent).toBe("v7");
  });
});

describe("PrototypeDetail interaction mode", () => {
  it("toggles between preview and comment and ignores re-clicking the active mode", () => {
    setup();
    expect(modeRadio("Preview").getAttribute("aria-checked")).toBe("true");
    fireEvent.click(modeRadio("Comment"));
    expect(modeRadio("Comment").getAttribute("aria-checked")).toBe("true");
    fireEvent.click(modeRadio("Comment"));
    expect(modeRadio("Comment").getAttribute("aria-checked")).toBe("true");
    fireEvent.click(modeRadio("Preview"));
    expect(modeRadio("Preview").getAttribute("aria-checked")).toBe("true");
  });

  it("clears a pending composer when switching back to preview", () => {
    const { send } = setup();
    fireEvent.click(modeRadio("Comment"));
    selectComposerTarget(send);
    expect(screen.getByLabelText(COMMENT_LABEL)).toBeTruthy();
    fireEvent.click(modeRadio("Preview"));
    expect(screen.queryByLabelText(COMMENT_LABEL)).toBeNull();
  });
});

describe("PrototypeDetail adding annotations", () => {
  it("adds a numbered annotation owned by the prototype owner and opens the rail", () => {
    const { send, onCommentsOpenChange } = setup();
    fireEvent.click(modeRadio("Comment"));
    selectComposerTarget(send);
    const textarea = screen.getByLabelText(COMMENT_LABEL);
    fireEvent.change(textarea, { target: { value: "  Needs contrast " } });
    fireEvent.keyDown(textarea, { key: "Enter" });

    expect(onCommentsOpenChange).toHaveBeenCalledWith(true);
    expect(rail().getByText("3/3")).toBeTruthy();
    expect(rail().getByText("Needs contrast")).toBeTruthy();
    expect(within(threadCard(702)).getByText(people.pascoe.name)).toBeTruthy();
    expect(rail().getByLabelText("Show comment 3 in preview")).toBeTruthy();
    expect(rail().getByText("New thing · /home")).toBeTruthy();
    expect(screen.queryByLabelText(COMMENT_LABEL)).toBeNull();
  });

  it("keeps proposed HTML changes on the new annotation", () => {
    const { send, layout } = setup();
    fireEvent.click(modeRadio("Comment"));
    selectComposerTarget(send);
    fireEvent.click(screen.getByLabelText("Show HTML editing"));
    fireEvent.change(screen.getByLabelText("Proposed font"), {
      target: { value: "Mono" },
    });
    fireEvent.change(screen.getByLabelText(COMMENT_LABEL), {
      target: { value: "Use mono" },
    });
    fireEvent.click(
      screen.getByLabelText("Create anchored comment with HTML changes")
    );
    layout(["new-anchor"]);
    fireEvent.pointerEnter(
      screen.getByLabelText("Open comment 3 on New thing")
    );
    fireEvent.click(screen.getByLabelText("Show HTML editing"));
    expect(screen.getByDisplayValue("Mono")).toBeTruthy();
  });

  it("cancels the composer on a pointerdown outside it", () => {
    const { send } = setup();
    fireEvent.click(modeRadio("Comment"));
    selectComposerTarget(send);
    fireEvent.pointerDown(document.body);
    expect(screen.queryByLabelText(COMMENT_LABEL)).toBeNull();
  });

  it("cancels the composer on a pointerdown that is not on an element", () => {
    const { send } = setup();
    fireEvent.click(modeRadio("Comment"));
    selectComposerTarget(send);
    fireEvent.pointerDown(globalThis.window);
    expect(screen.queryByLabelText(COMMENT_LABEL)).toBeNull();
  });

  it("keeps the composer on a pointerdown inside it", () => {
    const { send } = setup();
    fireEvent.click(modeRadio("Comment"));
    selectComposerTarget(send);
    fireEvent.pointerDown(screen.getByLabelText(COMMENT_LABEL));
    expect(screen.getByLabelText(COMMENT_LABEL)).toBeTruthy();
  });
});

describe("PrototypeDetail rail actions", () => {
  it("activates a thread: requests preview, opens the rail, selects it and navigates", () => {
    const { onPreviewRequested, onCommentsOpenChange, posted } = setup();
    posted.mockClear();
    fireEvent.click(rail().getByLabelText("Show comment 2 in preview"));
    expect(onPreviewRequested).toHaveBeenCalledTimes(1);
    expect(onCommentsOpenChange).toHaveBeenCalledWith(true);
    expect(threadCard(2).getAttribute("data-selected")).toBe("true");
    expect(threadCard(1).getAttribute("data-selected")).toBe("false");
    expect(posted.mock.calls.map((call) => call[0])).toContainEqual({
      source: HOST,
      type: "navigate",
      route: "/about",
      anchorId: "hello-team-copy",
      requestId: 1,
    });
  });

  it("clears a pending composer target when a thread is activated", () => {
    const { send } = setup();
    fireEvent.click(modeRadio("Comment"));
    selectComposerTarget(send);
    fireEvent.click(rail().getByLabelText("Show comment 1 in preview"));
    expect(screen.queryByLabelText("Annotation comment")).toBeNull();
  });

  it("toggles a thread between resolved and open", async () => {
    setup();
    expect(rail().getByText("2/2")).toBeTruthy();
    await userEvent.click(
      within(threadCard(1)).getByRole("button", { name: "More actions" })
    );
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Resolve thread" })
    );
    expect(rail().getByText("1/2")).toBeTruthy();
    await userEvent.click(
      within(threadCard(1)).getByRole("button", { name: "More actions" })
    );
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Reopen thread" })
    );
    expect(rail().getByText("2/2")).toBeTruthy();
  });

  it("deletes a thread and keeps another thread's selection", async () => {
    setup();
    fireEvent.click(rail().getByLabelText("Show comment 2 in preview"));
    await userEvent.click(
      within(threadCard(1)).getByRole("button", { name: "More actions" })
    );
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Delete" })
    );
    expect(rail().getByText("1/1")).toBeTruthy();
    expect(threadCard(2).getAttribute("data-selected")).toBe("true");
  });

  it("deletes the active thread and clears the selection", async () => {
    setup();
    fireEvent.click(rail().getByLabelText("Show comment 2 in preview"));
    await userEvent.click(
      within(threadCard(2)).getByRole("button", { name: "More actions" })
    );
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Delete" })
    );
    expect(rail().getByText("1/1")).toBeTruthy();
    expect(threadCard(1).getAttribute("data-selected")).toBe("false");
    expect(document.querySelector('[data-selected="true"]')).toBeNull();
  });

  it("appends a reply authored by the prototype owner", () => {
    setup();
    const card = within(threadCard(1));
    fireEvent.click(card.getByRole("button", { name: "Reply" }));
    fireEvent.change(card.getByPlaceholderText("Reply…"), {
      target: { value: "On it" },
    });
    fireEvent.click(card.getByRole("button", { name: "Reply" }));
    expect(card.getByText("On it")).toBeTruthy();
    expect(card.getByText(people.pascoe.name)).toBeTruthy();
  });

  it("edits a thread body from the rail", async () => {
    setup();
    await userEvent.click(
      within(threadCard(1)).getByRole("button", { name: "More actions" })
    );
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Edit" })
    );
    const card = within(threadCard(1));
    fireEvent.change(card.getByDisplayValue(v8Annotations[0]?.body ?? ""), {
      target: { value: "Rewritten" },
    });
    fireEvent.click(card.getByRole("button", { name: "Save" }));
    expect(card.getByText("Rewritten")).toBeTruthy();
  });

  it("keeps proposed changes when the rail edits only the body", async () => {
    const { layout } = setup();
    layout(["hello-primary-action"]);
    fireEvent.pointerEnter(
      screen.getByLabelText("Open comment 1 on Get started button")
    );
    fireEvent.click(screen.getByLabelText("Show HTML editing"));
    fireEvent.change(screen.getByLabelText("Proposed font"), {
      target: { value: "Serif" },
    });
    fireEvent.click(
      screen.getByLabelText("Create anchored comment with HTML changes")
    );
    await userEvent.click(
      within(threadCard(1)).getByRole("button", { name: "More actions" })
    );
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Edit" })
    );
    const card = within(threadCard(1));
    fireEvent.change(card.getByDisplayValue(v8Annotations[0]?.body ?? ""), {
      target: { value: "Rewritten" },
    });
    fireEvent.click(card.getByRole("button", { name: "Save" }));
    fireEvent.pointerEnter(
      screen.getByLabelText("Open comment 1 on Get started button")
    );
    fireEvent.click(screen.getByLabelText("Show HTML editing"));
    expect(screen.getByDisplayValue("Serif")).toBeTruthy();
    expect(screen.getByDisplayValue("Rewritten")).toBeTruthy();
  });
});
