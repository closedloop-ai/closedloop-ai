import { manualReorderHandleLabel } from "@repo/app/shared/lib/manual-reorder-handle-label";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { genericArtifacts } from "../../fixtures";
import { ArtifactHierarchyControls } from "../artifact-hierarchy-controls";

const artifact = genericArtifacts[0];

function mountHandle() {
  if (!artifact) {
    throw new Error("Expected a generic artifact fixture");
  }
  render(
    <ArtifactHierarchyControls
      artifact={artifact}
      onMoveDown={() => undefined}
      onMoveUp={() => undefined}
    />
  );
  return screen.getByRole("button", {
    name: manualReorderHandleLabel(artifact.slug || artifact.title),
  });
}

describe("grip tooltip during a drag (ISS-13056)", () => {
  it("closes when the drag starts and stays closed until it ends", () => {
    const handle = mountHandle();
    fireEvent.focus(handle);
    expect(screen.getByRole("tooltip")).toBeInTheDocument();

    fireEvent.dragStart(handle);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    fireEvent.blur(handle);
    fireEvent.focus(handle);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    fireEvent.dragEnd(handle);
    fireEvent.blur(handle);
    fireEvent.focus(handle);
    expect(screen.getByRole("tooltip")).toBeInTheDocument();
  });

  it("opens again after a pointer move when the moved row never got its dragend", () => {
    const handle = mountHandle();
    fireEvent.dragStart(handle);
    fireEvent.pointerMove(handle);
    fireEvent.focus(handle);
    expect(screen.getByRole("tooltip")).toBeInTheDocument();
  });
});
