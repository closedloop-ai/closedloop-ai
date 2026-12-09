import { ArtifactType } from "@repo/api/src/types/artifact";
import { Priority } from "@repo/api/src/types/common";
import { render } from "@repo/app/shared/test-fixtures/render-with-nav";
import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock(
  "@repo/app/documents/hooks/use-artifact-favorites",
  async () => await import("./__mocks__/use-artifact-favorites")
);

import { PRIORITY_TRIGGER_FIELD_LABEL } from "@repo/app/documents/components/artifact-field-menus";
import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import { DocumentRow } from "@repo/app/documents/components/table/document-row";
import type { RowEditHandlers } from "@repo/app/documents/components/table/row-edit-context";
import { DocumentColumn as Col } from "@repo/app/shared/hooks/use-column-visibility";
import {
  makeArtifact,
  makeRawArtifact,
} from "@repo/app/shared/test-fixtures/documents";

const PRIORITY_WORDS = [
  "Low",
  "Medium",
  "High",
  "Urgent",
  "No priority",
  "Unknown priority",
  "—",
];

const CHAMPION = '[data-slot="artifact-priority"]';
const GLYPH = '[data-slot="priority-icon"]';

const EDIT_HANDLERS: RowEditHandlers = { onUpdatePriority: vi.fn() };

afterEach(() => {
  cleanup();
});

function priorityMarksOutsideChampion(container: HTMLElement): string[] {
  const offenders: string[] = [];
  for (const glyph of container.querySelectorAll(GLYPH)) {
    if (!glyph.closest(CHAMPION)) {
      offenders.push(`glyph in <${glyph.parentElement?.tagName ?? "?"}>`);
    }
  }
  for (const node of container.querySelectorAll("*")) {
    if (node.childElementCount > 0) {
      continue;
    }
    const text = node.textContent?.trim() ?? "";
    if (PRIORITY_WORDS.includes(text) && !node.closest(CHAMPION)) {
      offenders.push(`"${text}" in <${node.tagName.toLowerCase()}>`);
    }
  }
  return offenders;
}

describe("the artifact grid paints priority through one path", () => {
  it("renders the priority cell inside the champion and nowhere else", () => {
    const item: DocumentRowItem = {
      kind: "document",
      data: makeArtifact({ priority: Priority.High }),
    };
    const { container } = render(
      <DocumentRow
        editHandlers={EDIT_HANDLERS}
        item={item}
        visibleColumns={[Col.Priority]}
      />
    );

    const marks = container.querySelectorAll(CHAMPION);
    expect(marks).toHaveLength(1);
    expect(marks[0].textContent).toContain("High");
    expect(container.querySelectorAll(GLYPH)).toHaveLength(1);

    expect(priorityMarksOutsideChampion(container)).toEqual([]);
  });

  it("keeps an unset priority on one path too", () => {
    const item: DocumentRowItem = {
      kind: "document",
      data: makeArtifact({ priority: null }),
    };
    const { container } = render(
      <DocumentRow
        editHandlers={EDIT_HANDLERS}
        item={item}
        visibleColumns={[Col.Priority]}
      />
    );

    const marks = container.querySelectorAll(CHAMPION);
    expect(marks).toHaveLength(1);
    expect(
      marks[0].querySelector('[data-slot="grid-empty-value"]')
    ).not.toBeNull();
    expect(priorityMarksOutsideChampion(container)).toEqual([]);
  });

  it("gives the whole cell one control and no separate caret", () => {
    const item: DocumentRowItem = {
      kind: "document",
      data: makeArtifact({ priority: Priority.Urgent }),
    };
    const { container } = render(
      <DocumentRow
        editHandlers={EDIT_HANDLERS}
        item={item}
        visibleColumns={[Col.Priority]}
      />
    );

    const trigger = screen.getByRole("button", { name: "Priority: Urgent" });
    expect(trigger.querySelector(CHAMPION)).not.toBeNull();
    expect(trigger).toHaveAttribute("aria-haspopup", "menu");
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    const vectors = trigger.querySelectorAll("svg");
    expect(vectors).toHaveLength(1);
    expect(vectors[0].closest(GLYPH)).not.toBeNull();
    expect(container.querySelectorAll(`button ${CHAMPION}`)).toHaveLength(1);
  });
});

describe("priority on the artifact grid's branch and session rows", () => {
  it("paints a branch row's priority through the champion, read-only", () => {
    const item: DocumentRowItem = {
      kind: "branch",
      data: makeRawArtifact(ArtifactType.Branch, { priority: Priority.High }),
    };
    const { container } = render(
      <DocumentRow
        editHandlers={EDIT_HANDLERS}
        item={item}
        visibleColumns={[Col.Priority]}
      />
    );

    expect(container.querySelectorAll(CHAMPION)).toHaveLength(1);
    expect(container.querySelectorAll(`${CHAMPION} ${GLYPH}`)).toHaveLength(1);
    expect(container.querySelectorAll(`button ${CHAMPION}`)).toHaveLength(0);
    expect(screen.queryByRole("button", { name: namesPriority })).toBeNull();
  });

  it("paints a session row's priority through the champion, read-only", () => {
    const item: DocumentRowItem = {
      kind: "session",
      data: makeRawArtifact(ArtifactType.Session, { priority: Priority.High }),
    };
    const { container } = render(
      <DocumentRow
        editHandlers={EDIT_HANDLERS}
        item={item}
        visibleColumns={[Col.Priority]}
      />
    );

    expect(container.querySelectorAll(CHAMPION)).toHaveLength(1);
    expect(container.querySelectorAll(`${CHAMPION} ${GLYPH}`)).toHaveLength(1);
    expect(container.querySelectorAll(`button ${CHAMPION}`)).toHaveLength(0);
    expect(screen.queryByRole("button", { name: namesPriority })).toBeNull();
  });

  it("does offer one on an artifact row, so the two above are a real refusal", () => {
    const item: DocumentRowItem = {
      kind: "document",
      data: makeArtifact({ priority: Priority.High }),
    };
    const { container } = render(
      <DocumentRow
        editHandlers={EDIT_HANDLERS}
        item={item}
        visibleColumns={[Col.Priority]}
      />
    );

    expect(container.querySelectorAll(`button ${CHAMPION}`)).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Priority: High" })).toBeTruthy();
  });
});

function namesPriority(name: string): boolean {
  return name
    .toLowerCase()
    .includes(PRIORITY_TRIGGER_FIELD_LABEL.toLowerCase());
}
