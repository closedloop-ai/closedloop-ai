// @vitest-environment jsdom

import { MANUAL_REORDER_HANDLE_NAME_PATTERN } from "@repo/app/shared/lib/manual-reorder-handle-label";
import { rowDragHandle } from "@repo/app/shared/test-fixtures/row-drag-handle";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { GenericArtifactKind } from "../../../generic-artifact-status";
import { genericArtifacts } from "../../fixtures";
import { HostedPlacementShell } from "./support/hosted-placement-shell";
import {
  EDIT_NAME_PREFIX,
  SHELL_FLOW_TIMEOUT_MS,
} from "./support/list-shell-harness";

function rowOf(slug: string): HTMLElement {
  const row = screen
    .getByRole("button", { name: `${EDIT_NAME_PREFIX}${slug}` })
    .closest<HTMLElement>("[data-grid-row]");
  if (!row) {
    throw new Error(`missing row ${slug}`);
  }
  return row;
}

describe("artifact list row placement port (ISS-13479)", {
  timeout: SHELL_FLOW_TIMEOUT_MS,
}, () => {
  it("reports a handle press to an enabled port only, never a press on the row body, and shows a handle only where its drop lands", () => {
    const [first, second] = genericArtifacts;
    if (!(first && second)) {
      throw new Error("expected two fixture artifacts");
    }
    const artifacts = [
      { ...first, parentArtifactId: null },
      { ...second, parentArtifactId: null },
    ];
    const closedPress = vi.fn();
    const closed = render(
      <HostedPlacementShell
        artifacts={artifacts}
        manualOrdering={false}
        onRowPointerDown={closedPress}
      />
    );
    expect(
      within(rowOf(second.slug)).queryByRole("button", {
        name: MANUAL_REORDER_HANDLE_NAME_PATTERN,
      })
    ).toBeNull();
    fireEvent.pointerDown(rowOf(second.slug));
    expect(closedPress).not.toHaveBeenCalled();
    closed.unmount();

    const openPress = vi.fn();
    render(
      <HostedPlacementShell
        artifacts={artifacts}
        manualOrdering
        onRowPointerDown={openPress}
      />
    );
    fireEvent.pointerDown(rowOf(second.slug));
    expect(openPress).not.toHaveBeenCalled();
    fireEvent.pointerDown(
      within(rowOf(second.slug)).getByRole("button", {
        name: MANUAL_REORDER_HANDLE_NAME_PATTERN,
      })
    );
    expect(openPress).toHaveBeenCalledExactlyOnceWith(second.id);
  });

  it("shows the handle for a writable grouping only when no row drop is offered", () => {
    const [first, second] = genericArtifacts;
    if (!(first && second)) {
      throw new Error("expected two fixture artifacts");
    }
    const artifacts = [
      { ...first, parentArtifactId: null },
      { ...second, parentArtifactId: null },
    ];
    const writable = (field: string) => field === "owner";
    window.history.replaceState({}, "", "/?group=tags");
    const tags = render(
      <HostedPlacementShell
        artifacts={artifacts}
        canGroupDropField={writable}
        manualOrdering={false}
        offered={false}
      />
    );
    expect(
      within(rowOf(second.slug)).queryByRole("button", {
        name: MANUAL_REORDER_HANDLE_NAME_PATTERN,
      })
    ).toBeNull();
    tags.unmount();

    window.history.replaceState({}, "", "/?group=owner");
    render(
      <HostedPlacementShell
        artifacts={artifacts}
        canGroupDropField={writable}
        manualOrdering={false}
        offered={false}
      />
    );
    expect(rowDragHandle(rowOf(second.slug))).toBeTruthy();
  });

  it("keeps the handle live under a sort, grouped or not, on a host whose band drop writes order", () => {
    const [, second] = hostedArtifacts();
    for (const url of [
      "/?group=owner&sort=name&direction=asc",
      "/?sort=name&direction=asc",
    ]) {
      const view = mountOrderWritingHost(url, true);
      const live = rowDragHandle(rowOf(second.slug));
      expect(live).toBeEnabled();
      expect(live).toHaveAttribute("draggable", "true");
      view.unmount();
    }
  });

  it.each([
    "/",
    "/?group=owner",
    "/?sort=name&direction=asc",
    "/?group=owner&sort=name&direction=asc",
  ])(
    "shows no handle at %s when placement is not permitted and the band drop writes order",
    (url) => {
      const [, second] = hostedArtifacts();
      mountOrderWritingHost(url, false);
      expect(
        within(rowOf(second.slug)).queryByRole("button", {
          name: MANUAL_REORDER_HANDLE_NAME_PATTERN,
        })
      ).toBeNull();
    }
  );

  it("shows no handle on a row that cannot be dragged while grouped by Status", () => {
    const [first, second] = hostedArtifacts();
    const locked = { ...second, kind: GenericArtifactKind.Deployment };
    const mount = (url: string) => {
      window.history.replaceState({}, "", url);
      return render(
        <HostedPlacementShell artifacts={[first, locked]} manualOrdering />
      );
    };

    const grouped = mount("/?group=status");
    expect(rowDragHandle(rowOf(first.slug))).toBeEnabled();
    expect(
      within(rowOf(locked.slug)).queryByRole("button", {
        name: MANUAL_REORDER_HANDLE_NAME_PATTERN,
      })
    ).toBeNull();
    grouped.unmount();

    mount("/");
    expect(rowDragHandle(rowOf(locked.slug))).toBeEnabled();
  });

  it("shows no handle on a row that cannot be placed, unless a band takes its drop", () => {
    const [first, second] = hostedArtifacts();
    const mount = (url: string) => {
      window.history.replaceState({}, "", url);
      return render(
        <HostedPlacementShell
          artifacts={[first, second]}
          canGroupDropField={(field) => field === "owner"}
          canPlaceRow={(artifact) => artifact.id !== second.id}
          manualOrdering
        />
      );
    };
    const handleOf = (slug: string) =>
      within(rowOf(slug)).queryByRole("button", {
        name: MANUAL_REORDER_HANDLE_NAME_PATTERN,
      });

    const ungrouped = mount("/");
    expect(handleOf(first.slug)).toBeEnabled();
    expect(handleOf(second.slug)).toBeNull();
    ungrouped.unmount();

    const sorted = mount("/?sort=name&direction=asc");
    expect(handleOf(first.slug)).toBeEnabled();
    expect(handleOf(second.slug)).toBeNull();
    sorted.unmount();

    mount("/?group=owner");
    expect(handleOf(first.slug)).toBeEnabled();
    expect(handleOf(second.slug)).toBeEnabled();
  });
});

function hostedArtifacts() {
  const [first, second] = genericArtifacts;
  if (!(first && second)) {
    throw new Error("expected two fixture artifacts");
  }
  return [
    { ...first, parentArtifactId: null },
    { ...second, parentArtifactId: null },
  ] as const;
}

function mountOrderWritingHost(url: string, placementPermitted: boolean) {
  window.history.replaceState({}, "", url);
  return render(
    <HostedPlacementShell
      artifacts={[...hostedArtifacts()]}
      canGroupDropField={(field) => field === "owner"}
      groupDropWritesOrder
      manualOrdering={placementPermitted}
      offered={placementPermitted}
    />
  );
}
