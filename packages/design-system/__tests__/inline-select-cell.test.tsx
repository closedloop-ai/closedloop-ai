import {
  InlineMultiSelectCell,
  InlineSelectCell,
} from "@closedloop-ai/design-system/components/ui/inline-select-cell";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

const PRIORITIES = [
  { value: "urgent", label: "Urgent" },
  { value: "low", label: "Low" },
];

const LABELS = [
  { value: "infra", label: "Infra" },
  { value: "ux", label: "UX" },
];

async function flushCommitQueue() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

function openMenu(name: string) {
  fireEvent.pointerDown(
    screen.getByRole("button", { name }),
    new MouseEvent("pointerdown", { bubbles: true })
  );
}

function dismissMenu() {
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
}

describe("InlineSelectCell", () => {
  it("names the trigger for the field and its current value", () => {
    render(
      <>
        <InlineSelectCell
          label="Priority"
          onCommit={() => undefined}
          options={PRIORITIES}
          value="urgent"
        />
        <InlineSelectCell
          label="Priority"
          onCommit={() => undefined}
          options={PRIORITIES}
          value=""
        />
      </>
    );

    expect(
      screen.getByRole("button", { name: "Edit Priority, currently Urgent" })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Set Priority" })
    ).toBeInTheDocument();
  });

  it("commits the option the user picked, in the cell they picked it in", async () => {
    const onCommitFirst = vi.fn();
    const onCommitSecond = vi.fn();
    render(
      <>
        <InlineSelectCell
          label="Priority"
          onCommit={onCommitFirst}
          options={PRIORITIES}
          value="urgent"
        />
        <InlineSelectCell
          label="Severity"
          onCommit={onCommitSecond}
          options={PRIORITIES}
          value="low"
        />
      </>
    );

    openMenu("Edit Severity, currently Low");
    fireEvent.click(
      await screen.findByRole("menuitemradio", { name: "Urgent" })
    );

    await flushCommitQueue();
    expect(onCommitSecond).toHaveBeenCalledWith("urgent");
    expect(onCommitFirst).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Edit Severity, currently Urgent" })
      ).toBeInTheDocument()
    );
  });

  it("puts the previous option back when the commit is rejected", async () => {
    const onCommit = vi
      .fn()
      .mockRejectedValue(new Error("the server refused it"));
    render(
      <InlineSelectCell
        label="Priority"
        onCommit={onCommit}
        options={PRIORITIES}
        value="urgent"
      />
    );

    openMenu("Edit Priority, currently Urgent");
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "Low" }));

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Edit Priority, currently Urgent" })
      ).toBeInTheDocument()
    );
  });

  it("writes nothing when the menu is dismissed", async () => {
    const onCommit = vi.fn();
    render(
      <InlineSelectCell
        label="Priority"
        onCommit={onCommit}
        options={PRIORITIES}
        value="urgent"
      />
    );

    openMenu("Edit Priority, currently Urgent");
    await screen.findByRole("menuitemradio", { name: "Low" });
    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: "Escape",
    });

    await waitFor(() =>
      expect(
        screen.queryByRole("menuitemradio", { name: "Low" })
      ).not.toBeInTheDocument()
    );
    await flushCommitQueue();
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("does not write when the user re-picks the committed option", async () => {
    const onCommit = vi.fn();
    render(
      <InlineSelectCell
        label="Priority"
        onCommit={onCommit}
        options={PRIORITIES}
        value="urgent"
      />
    );

    openMenu("Edit Priority, currently Urgent");
    fireEvent.click(
      await screen.findByRole("menuitemradio", { name: "Urgent" })
    );

    await flushCommitQueue();
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("shows a committed value no option carries rather than an empty cell", () => {
    render(
      <InlineSelectCell
        label="Priority"
        onCommit={() => undefined}
        options={PRIORITIES}
        value="archived"
      />
    );

    expect(
      screen.getByRole("button", {
        name: "Edit Priority, currently archived (unknown)",
      })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Set Priority" })
    ).not.toBeInTheDocument();
  });

  it("renders no control at all when read-only", () => {
    render(
      <InlineSelectCell
        label="Priority"
        onCommit={() => undefined}
        options={PRIORITIES}
        readOnly
        value="urgent"
      />
    );

    expect(screen.getByText("Urgent")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});

describe("InlineMultiSelectCell", () => {
  it("adds the toggled value and leaves the rest of the set alone", async () => {
    const onCommit = vi.fn();
    render(
      <InlineMultiSelectCell
        label="Labels"
        onCommit={onCommit}
        options={LABELS}
        values={["infra"]}
      />
    );

    openMenu("Edit Labels, currently Infra");
    fireEvent.click(
      await screen.findByRole("menuitemcheckbox", { name: "UX" })
    );

    await flushCommitQueue();
    expect(onCommit).toHaveBeenCalledWith(["infra", "ux"]);
    dismissMenu();
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Edit Labels, currently Infra, UX" })
      ).toBeInTheDocument()
    );
  });

  it("removes a value that is already in the set", async () => {
    const onCommit = vi.fn();
    render(
      <InlineMultiSelectCell
        label="Labels"
        onCommit={onCommit}
        options={LABELS}
        values={["infra", "ux"]}
      />
    );

    openMenu("Edit Labels, currently Infra, UX");
    fireEvent.click(
      await screen.findByRole("menuitemcheckbox", { name: "Infra" })
    );

    await flushCommitQueue();
    expect(onCommit).toHaveBeenCalledWith(["ux"]);
  });

  it("puts the previous set back when the toggle is rejected", async () => {
    const onCommit = vi
      .fn()
      .mockRejectedValue(new Error("the server refused it"));
    render(
      <InlineMultiSelectCell
        label="Labels"
        onCommit={onCommit}
        options={LABELS}
        values={["infra"]}
      />
    );

    openMenu("Edit Labels, currently Infra");
    fireEvent.click(
      await screen.findByRole("menuitemcheckbox", { name: "UX" })
    );
    dismissMenu();

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Edit Labels, currently Infra" })
      ).toBeInTheDocument()
    );
  });

  it("keeps a value no option carries, and says it is unknown", () => {
    render(
      <InlineMultiSelectCell
        label="Labels"
        onCommit={() => undefined}
        options={LABELS}
        values={["infra", "retired"]}
      />
    );

    expect(
      screen.getByRole("button", {
        name: "Edit Labels, currently Infra, retired (unknown)",
      })
    ).toBeInTheDocument();
  });

  it("re-submits the unknown value it is showing, not a set without it", async () => {
    const onCommit = vi.fn();
    render(
      <InlineMultiSelectCell
        label="Labels"
        onCommit={onCommit}
        options={LABELS}
        values={["retired"]}
      />
    );

    openMenu("Edit Labels, currently retired (unknown)");
    fireEvent.click(
      await screen.findByRole("menuitemcheckbox", { name: "UX" })
    );

    await flushCommitQueue();
    expect(onCommit).toHaveBeenCalledWith(["retired", "ux"]);
  });

  it("dispatches a second toggle only once the first has settled", async () => {
    const settle: ((value: unknown) => void)[] = [];
    const onCommit = vi.fn(
      () =>
        new Promise((resolve) => {
          settle.push(resolve);
        })
    );
    render(
      <InlineMultiSelectCell
        label="Labels"
        onCommit={onCommit}
        options={LABELS}
        values={[]}
      />
    );

    openMenu("Set Labels");
    fireEvent.click(
      await screen.findByRole("menuitemcheckbox", { name: "Infra" })
    );
    fireEvent.click(
      await screen.findByRole("menuitemcheckbox", { name: "UX" })
    );
    await flushCommitQueue();

    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenLastCalledWith(["infra"]);

    settle[0]?.(undefined);
    await waitFor(() => expect(onCommit).toHaveBeenCalledTimes(2));
    expect(onCommit).toHaveBeenLastCalledWith(["infra", "ux"]);
  });

  it("collapses the values that do not fit into a +N rather than spilling", () => {
    render(
      <InlineMultiSelectCell
        label="Labels"
        onCommit={() => undefined}
        options={LABELS}
        values={["infra", "ux"]}
      />
    );

    expect(screen.getByText("+2")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Edit Labels, currently Infra, UX" })
    ).toBeInTheDocument();
  });

  it("keeps a pick in flight when the parent rebuilds the array each render", async () => {
    const onCommit = vi.fn(() => new Promise<void>(() => undefined));
    render(<RebuildingParent onCommit={onCommit} />);

    openMenu("Edit Labels, currently Infra");
    fireEvent.click(
      await screen.findByRole("menuitemcheckbox", { name: "UX" })
    );
    await flushCommitQueue();

    expect(onCommit).toHaveBeenCalledWith(["infra", "ux"]);
    dismissMenu();
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Edit Labels, currently Infra, UX" })
      ).toBeInTheDocument()
    );
  });

  it("names an empty set for the action rather than the absence", () => {
    render(
      <InlineMultiSelectCell
        label="Labels"
        onCommit={() => undefined}
        options={LABELS}
        values={[]}
      />
    );

    expect(
      screen.getByRole("button", { name: "Set Labels" })
    ).toBeInTheDocument();
  });
});

function RebuildingParent({
  onCommit,
}: {
  onCommit: (next: readonly string[]) => Promise<unknown>;
}) {
  const [, force] = useState(0);
  return (
    <InlineMultiSelectCell
      label="Labels"
      onCommit={(next) => {
        force((count) => count + 1);
        return onCommit(next);
      }}
      options={LABELS}
      values={["infra"]}
    />
  );
}
