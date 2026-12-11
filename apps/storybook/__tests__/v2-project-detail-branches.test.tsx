import { composeStory } from "@storybook/react";
import { afterEach, describe, expect, it } from "vitest";
import { projectTreeFixture } from "../stories/surfaces-v2/fixtures/projects-fixtures";
import meta, {
  ManualOrdering,
  Narrow,
} from "../stories/surfaces-v2/v2-project-detail.stories";

const NARROW_TITLE = "Trace timeline rollout notes";

afterEach(() => {
  document.body.replaceChildren();
});

function mount(html: string): HTMLElement {
  const canvas = document.createElement("div");
  canvas.innerHTML = html;
  document.body.append(canvas);
  return canvas;
}

describe("Project Detail play guards", () => {
  it("Narrow names the row whose name cell has a title but no status icon", async () => {
    const canvasElement = mountNarrow(
      `<span class="truncate">${NARROW_TITLE}</span>`
    );
    await expect(
      composeStory(Narrow, meta).play?.({ canvasElement })
    ).rejects.toThrow(
      "Missing narrow status or title in row-a: status=false title=true"
    );
  });

  it("Narrow names the row whose name cell has a status icon but no title", async () => {
    const canvasElement = mountNarrow(
      `<span data-slot="status-icon"></span><span>${NARROW_TITLE}</span>`
    );
    await expect(
      composeStory(Narrow, meta).play?.({ canvasElement })
    ).rejects.toThrow(
      "Missing narrow status or title in row-a: status=true title=false"
    );
  });

  it("ManualOrdering skips a row with no disclosure, then names a title that is not in a row", async () => {
    const root = projectTreeFixture.nodes[0]?.root.name ?? "";
    const plan = projectTreeFixture.nodes[0]?.children[0]?.name ?? "";
    const canvasElement = mount(`
      <div role="treegrid">
        <div role="row"><span>${root}</span></div>
      </div>
      <p>${plan}</p>`);
    await expect(
      composeStory(ManualOrdering, meta).play?.({ canvasElement })
    ).rejects.toThrow(
      `Project Detail hierarchy story requires the ${plan} row`
    );
  });
});

function mountNarrow(firstNameCell: string): HTMLElement {
  return mount(`
    <div role="grid">
      <div role="row"><div role="columnheader">Name</div></div>
      <div data-grid-row data-grid-card-id="a" data-grid-row-id="row-a">
        <div role="gridcell">${firstNameCell}</div>
      </div>
      <div data-grid-row data-grid-card-id="b" data-grid-row-id="row-b">
        <div role="gridcell"></div>
      </div>
    </div>`);
}
