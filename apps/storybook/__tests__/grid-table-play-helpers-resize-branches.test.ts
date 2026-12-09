import { afterEach, describe, expect, it } from "vitest";
import { playKeyboardResize } from "../stories/grid-table-play-helpers";

afterEach(() => {
  document.body.innerHTML = "";
});

describe("playKeyboardResize", () => {
  it("raises naming the readout when the raw readout does not end in the width", async () => {
    const canvas = document.createElement("div");
    canvas.innerHTML = `
      <button type="button" aria-label="Resize Owner column, use arrow keys"></button>
      <span>Owner → 120px </span>
    `;
    document.body.append(canvas);

    await expect(playKeyboardResize(canvas)).rejects.toThrow(
      'no resize reported, readout was "Owner → 120px "'
    );
  });
});
