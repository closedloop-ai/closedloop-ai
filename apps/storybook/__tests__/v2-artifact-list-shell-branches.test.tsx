import { selectionSentence } from "@repo/app/shared/components/generic-artifact-surface/bulk-action-bar";
import { genericArtifactColumns } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import { genericArtifacts } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { composeStory } from "@storybook/react";
import { afterEach, describe, expect, it } from "vitest";
import meta, {
  SelectionReconciliation,
} from "../stories/composites-v2/v2-artifact-list-shell.stories";

const [FIRST, SECOND] = genericArtifacts;
const OWNER_LABEL =
  genericArtifactColumns.find(({ id }) => id === "owner")?.label ?? "";
const TWO_SELECTED = selectionSentence(2);

const story = composeStory(SelectionReconciliation, meta);

afterEach(() => {
  document.body.replaceChildren();
});

function cell(rowId: string | undefined): string {
  return `<div data-grid-row-id="${rowId}"><div data-column-id="updated"></div></div>`;
}

function mount(html: string): HTMLElement {
  const canvas = document.createElement("div");
  canvas.innerHTML = `<button type="button" aria-expanded="false">${OWNER_LABEL} column options</button>${html}`;
  const menu = document.createElement("div");
  menu.innerHTML = `<div role="menuitem">Group</div>`;
  document.body.append(canvas, menu);
  return canvas;
}

describe("Artifact List Shell play guards", () => {
  it("names the row that has no selectable cell", async () => {
    const canvasElement = mount("");
    await expect(story.play?.({ canvasElement })).rejects.toThrow(
      `Expected selectable row ${FIRST?.id}`
    );
  });

  it("fails when the selection status output is missing", async () => {
    const canvasElement = mount(cell(FIRST?.id) + cell(SECOND?.id));
    await expect(story.play?.({ canvasElement })).rejects.toThrow(
      "Expected the artifact selection status"
    );
  });

  it("names the group when no matching button carries aria-expanded", async () => {
    const canvasElement = mount(
      `${cell(FIRST?.id)}${cell(SECOND?.id)}
      <output aria-live="polite">${TWO_SELECTED}</output>
      <div role="toolbar" aria-label="${TWO_SELECTED}"></div>
      <div data-grid-group-header><button type="button">${FIRST?.owner}</button></div>`
    );
    await expect(story.play?.({ canvasElement })).rejects.toThrow(
      `Expected group toggle ${FIRST?.owner}`
    );
  });
});
