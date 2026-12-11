import {
  AgentSessionCapability,
  createHttpAgentSessionsDataSource,
} from "@repo/app/agents/data-source/agent-sessions-data-source";
import { manualReorderHandleLabel } from "@repo/app/shared/lib/manual-reorder-handle-label";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SORTED_DOCUMENTS_UNGROUPED } from "../stories/support/list-row-drag-artifact-fixtures";
import {
  bandHeaderOfRow,
  nonPriorityWriteKeys,
  READ_ONLY_SESSION,
  readOnlySessionSource,
  WRITABLE_SESSION,
} from "../stories/support/list-row-drag-decision-fixtures";
import {
  artifactMatrixCell,
  HandleState,
  playHandleMatrix,
} from "../stories/support/list-row-drag-handle-matrix";
import {
  pressRowDragHandle,
  rangeDragAcrossRows,
  rowDragHandle,
  storyGridRowById,
  storyGroupHeader,
} from "../stories/support/list-row-drag-story-fixtures";

const MISSING_ROW = /missing grid row ghost/;
const ONE_HANDLE = /one drag handle at most/;
const MISSING_HEADER = /missing group header Nowhere/;
const NEEDS_GRID_BODY = /two rows inside a grid body/;
const NO_BAND = /row lonely is painted in no band/;
const NO_CAPABILITIES = /projects no per-row capabilities/;
const STAGE_MISSING = /the matrix stage is not mounted/;
const TWO_CELLS_FAILED = /2 of 2 cells failed/;
const NO_STATE_FOR_ROW = /names no handle state for row 1/;

type MatrixContext = Parameters<typeof playHandleMatrix>[0];

const mountedHosts: HTMLElement[] = [];

afterEach(() => {
  for (const host of mountedHosts.splice(0)) {
    host.remove();
  }
});

function mount(html: string): HTMLElement {
  const host = document.createElement("div");
  host.innerHTML = html;
  document.body.append(host);
  mountedHosts.push(host);
  return host;
}

describe("list-row-drag story fixtures", () => {
  it("storyGridRowById throws naming a row the grid does not paint", () => {
    const canvas = mount('<div data-grid-row-id="a"></div>');
    expect(() => storyGridRowById(canvas, "ghost")).toThrow(MISSING_ROW);
  });

  it("rowDragHandle ignores a handle with no aria-label and refuses two handles", () => {
    const label = manualReorderHandleLabel("Row");
    const unnamed = mount(
      '<div data-grid-row-id="u"><button data-grid-row-drag-handle></button></div>'
    );
    expect(rowDragHandle(unnamed)).toBeNull();
    const doubled = mount(
      `<div data-grid-row-id="d"><button data-grid-row-drag-handle aria-label="${label}"></button><button data-grid-row-drag-handle aria-label="${label}"></button></div>`
    );
    expect(() => rowDragHandle(doubled)).toThrow(ONE_HANDLE);
  });

  it("storyGroupHeader throws naming a band no header carries", () => {
    const canvas = mount(
      "<div data-grid-group-header><button data-grid-group-toggle>High</button></div>"
    );
    expect(() => storyGroupHeader(canvas, "Nowhere")).toThrow(MISSING_HEADER);
  });

  it("rangeDragAcrossRows refuses rows outside a grid body", async () => {
    const canvas = mount(
      '<div data-grid-row-id="a"></div><div data-grid-row-id="b"></div>'
    );
    const rows = [
      ...canvas.querySelectorAll<HTMLElement>("[data-grid-row-id]"),
    ];
    await expect(rangeDragAcrossRows(rows)).rejects.toThrow(NEEDS_GRID_BODY);
  });

  it("rangeDragAcrossRows keeps real geometry and presses the row itself when it has no cell", async () => {
    const canvas = mount(
      '<div data-grid-body><div data-grid-row-id="a"></div><div data-grid-row-id="b"></div></div>'
    );
    const rows = [
      ...canvas.querySelectorAll<HTMLElement>("[data-grid-row-id]"),
    ];
    const firstRect = new DOMRect(0, 10, 600, 30);
    const lastRect = new DOMRect(0, 50, 600, 30);
    const [first, last] = rows;
    if (!(first && last)) {
      throw new Error("two rows expected");
    }
    first.getBoundingClientRect = () => firstRect;
    last.getBoundingClientRect = () => lastRect;
    const pressed: EventTarget[] = [];
    canvas.addEventListener("pointerdown", (event) => {
      if (event.target) {
        pressed.push(event.target);
      }
    });
    await rangeDragAcrossRows(rows);
    expect(first.getBoundingClientRect()).toBe(firstRect);
    expect(last.getBoundingClientRect()).toBe(lastRect);
    expect(pressed[0]).toBe(first);
  });

  it("pressRowDragHandle presses the handle and waits until the press settles", async () => {
    const handle = mount("<button></button>");
    const presses = vi.fn();
    handle.addEventListener("pointerdown", presses);
    let reads = 0;
    await pressRowDragHandle(handle, () => {
      reads += 1;
      return reads >= 2;
    });
    expect(presses).toHaveBeenCalledTimes(1);
    expect(reads).toBeGreaterThanOrEqual(2);
  });
});

describe("list-row-drag decision fixtures", () => {
  it("bandHeaderOfRow throws for a row painted outside any band", () => {
    const canvas = mount('<div data-grid-row-id="lonely"></div>');
    expect(() => bandHeaderOfRow(canvas, "lonely")).toThrow(NO_BAND);
  });

  it("nonPriorityWriteKeys flags a body that is not an object", () => {
    expect(nonPriorityWriteKeys(null)).toEqual(["<not an object>"]);
    expect(nonPriorityWriteKeys("priority")).toEqual(["<not an object>"]);
  });

  it("readOnlySessionSource refuses the priority write for the read-only row only", () => {
    const source = readOnlySessionSource(
      createHttpAgentSessionsDataSource({ get: vi.fn(), patch: vi.fn() })
    );
    expect(
      source.capabilitiesForSession?.(READ_ONLY_SESSION.id)[
        AgentSessionCapability.UpdatePriority
      ]
    ).toBe(false);
    expect(
      source.capabilitiesForSession?.(WRITABLE_SESSION.id)[
        AgentSessionCapability.UpdatePriority
      ]
    ).toBe(true);
  });

  it("readOnlySessionSource throws for a source with no per-row capabilities", () => {
    const http = createHttpAgentSessionsDataSource({ get: vi.fn() });
    expect(() =>
      readOnlySessionSource({ ...http, capabilitiesForSession: undefined })
    ).toThrow(NO_CAPABILITIES);
  });
});

describe("list-row-drag handle matrix", () => {
  it("playHandleMatrix fails when no matrix stage is mounted", async () => {
    const canvasElement = mount("<div></div>");
    const step: MatrixContext["step"] = vi.fn();
    await expect(playHandleMatrix({ canvasElement, step }, [])).rejects.toThrow(
      STAGE_MISSING
    );
  });

  it("playHandleMatrix runs every cell and reports each failure by cell name", async () => {
    const canvasElement = mount("<div data-handle-matrix-stage></div>");
    const cells = [
      { grouped: false, name: "first", rows: [] },
      { grouped: false, name: "second", rows: [] },
    ];
    let calls = 0;
    const step: MatrixContext["step"] = () => {
      calls += 1;
      if (calls === 1) {
        throw new Error("boom");
      }
      return Promise.reject(new Error("bang"));
    };
    const failure = playHandleMatrix({ canvasElement, step }, cells);
    await expect(failure).rejects.toThrow(TWO_CELLS_FAILED);
    await expect(failure).rejects.toThrow("[first] boom");
    await expect(failure).rejects.toThrow("[second] bang");
  });

  it("artifactMatrixCell throws when a per-row state list is short of the case's rows", () => {
    expect(() =>
      artifactMatrixCell("ungrouped", SORTED_DOCUMENTS_UNGROUPED, [
        HandleState.Live,
      ])
    ).toThrow(NO_STATE_FOR_ROW);
  });
});
