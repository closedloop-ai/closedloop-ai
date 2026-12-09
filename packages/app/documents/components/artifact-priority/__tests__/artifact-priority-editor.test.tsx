import { Priority } from "@repo/api/src/types/common";
import { priorityTriggerLabel } from "@repo/app/documents/components/artifact-field-menus";
import { ArtifactPriorityEditor } from "@repo/app/documents/components/artifact-priority/artifact-priority-editor";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import {
  ARTIFACT_PRIORITY_SUPPORT,
  type ArtifactPrioritySupport,
  ArtifactPrioritySurface,
  ArtifactPriorityVariant,
} from "@repo/app/shared/lib/artifact-priority-ownership";
import {
  PRIORITY_LABEL_NONE,
  priorityLabel,
} from "@repo/design-system/lib/priority-order";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactElement, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const ARTIFACT_SUPPORT =
  ARTIFACT_PRIORITY_SUPPORT[ArtifactPrioritySurface.Artifact];
const UNSUPPORTED_SUPPORT: ArtifactPrioritySupport = {
  adapter: "test",
  reason: "carries no priority",
  supported: false,
};

const CHAMPION = '[data-slot="artifact-priority"]';

afterEach(() => {
  cleanup();
});

function gated(children: ReactElement) {
  return (
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({
        enabledFlags: [],
      })}
    >
      {children}
    </FeatureFlagAdapterProvider>
  );
}

describe("ArtifactPriorityEditor — keyboard and focus", () => {
  it("opens from the keyboard and returns focus to the trigger on Escape", async () => {
    const user = userEvent.setup();
    render(
      <ArtifactPriorityEditor
        onSelect={vi.fn()}
        priority={Priority.High}
        support={ARTIFACT_SUPPORT}
        variant={ArtifactPriorityVariant.Editor}
      />
    );

    const trigger = screen.getByRole("button", { name: "Priority: High" });
    await user.tab();
    expect(trigger).toHaveFocus();
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(trigger).toHaveAttribute("aria-expanded", "true")
    );
    expect(await screen.findByRole("menu")).toBeTruthy();

    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(trigger).toHaveAttribute("aria-expanded", "false")
    );
    expect(trigger).toHaveFocus();
  });

  it("commits the picked member and returns focus to the trigger", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(
      <ArtifactPriorityEditor
        onSelect={onSelect}
        priority={Priority.Low}
        support={ARTIFACT_SUPPORT}
        variant={ArtifactPriorityVariant.Editor}
      />
    );

    const trigger = screen.getByRole("button", { name: "Priority: Low" });
    await user.click(trigger);
    await user.click(await screen.findByRole("menuitem", { name: "Urgent" }));

    expect(onSelect).toHaveBeenCalledWith(Priority.Urgent);
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it("renders no control at all on a surface that carries no priority", () => {
    const { container } = render(
      <ArtifactPriorityEditor
        onSelect={vi.fn()}
        priority={Priority.High}
        support={UNSUPPORTED_SUPPORT}
        variant={ArtifactPriorityVariant.Editor}
      />
    );

    expect(screen.queryByRole("button")).toBeNull();
    expect(container.querySelector(CHAMPION)).not.toBeNull();
  });

  it("renders no control when the surface supplies no commit path", () => {
    const { container } = render(
      <ArtifactPriorityEditor
        priority={Priority.High}
        support={ARTIFACT_SUPPORT}
        variant={ArtifactPriorityVariant.Editor}
      />
    );

    expect(screen.queryByRole("button")).toBeNull();
    expect(container.querySelector(CHAMPION)).not.toBeNull();
  });

  it("renders no control when the caller declares the row read-only", () => {
    const { container } = render(
      <ArtifactPriorityEditor
        onSelect={vi.fn()}
        priority={Priority.High}
        readOnly
        support={ARTIFACT_SUPPORT}
        variant={ArtifactPriorityVariant.Editor}
      />
    );

    expect(screen.queryByRole("button")).toBeNull();
    expect(container.querySelector(CHAMPION)).not.toBeNull();
    cleanup();
    render(
      <ArtifactPriorityEditor
        onSelect={vi.fn()}
        priority={Priority.High}
        support={ARTIFACT_SUPPORT}
        variant={ArtifactPriorityVariant.Editor}
      />
    );
    expect(screen.getByRole("button", { name: "Priority: High" })).toBeTruthy();
  });
});

function Row({
  commit,
  initial,
}: {
  commit: (priority: Priority | null) => Promise<unknown>;
  initial: Priority | null;
}) {
  const [priority, setPriority] = useState(initial);
  const [pending, setPending] = useState(false);
  const onSelect = async (next: Priority | null) => {
    setPriority(next);
    setPending(true);
    try {
      await commit(next);
    } finally {
      setPending(false);
    }
  };
  return (
    <ArtifactPriorityEditor
      mutationActivity={pending}
      onSelect={onSelect}
      priority={priority}
      support={ARTIFACT_SUPPORT}
      variant={ArtifactPriorityVariant.Editor}
    />
  );
}

describe("ArtifactPriorityEditor — a real write in flight", () => {
  it("announces the write while it is out, and stops when it settles", async () => {
    const user = userEvent.setup();
    let resolveCommit: (() => void) | undefined;
    const commit = vi.fn(
      () =>
        new Promise<unknown>((resolve) => {
          resolveCommit = () => resolve({});
        })
    );
    const { container } = render(
      gated(<Row commit={commit} initial={Priority.Low} />)
    );

    expect(container.querySelector(CHAMPION)).not.toHaveAttribute("aria-busy");

    await user.click(screen.getByRole("button", { name: "Priority: Low" }));
    await user.click(await screen.findByRole("menuitem", { name: "Urgent" }));

    await waitFor(() =>
      expect(container.querySelector(CHAMPION)).toHaveAttribute(
        "aria-busy",
        "true"
      )
    );

    resolveCommit?.();
    await waitFor(() =>
      expect(container.querySelector(CHAMPION)).not.toHaveAttribute("aria-busy")
    );
  });
});

describe("ArtifactPriorityEditor — the trigger's accessible name", () => {
  it("is the visible word where the mark states the absence in words", () => {
    render(
      <ArtifactPriorityEditor
        onSelect={vi.fn()}
        priority={null}
        support={ARTIFACT_SUPPORT}
        variant={ArtifactPriorityVariant.DetailField}
      />
    );

    expect(
      screen.getByRole("button", { name: PRIORITY_LABEL_NONE })
    ).toHaveTextContent(PRIORITY_LABEL_NONE);
    expect(
      screen.queryByRole("button", { name: priorityTriggerLabel(null) })
    ).toBeNull();
  });

  it("is still the trigger label on a dense cell, which paints no word", () => {
    render(
      <ArtifactPriorityEditor
        onSelect={vi.fn()}
        priority={null}
        support={ARTIFACT_SUPPORT}
        variant={ArtifactPriorityVariant.Editor}
      />
    );

    const trigger = screen.getByRole("button", {
      name: priorityTriggerLabel(null),
    });
    expect(trigger).not.toHaveTextContent(PRIORITY_LABEL_NONE);
  });

  it("keeps the field in the name for a value that is set", () => {
    render(
      <ArtifactPriorityEditor
        onSelect={vi.fn()}
        priority={Priority.High}
        support={ARTIFACT_SUPPORT}
        variant={ArtifactPriorityVariant.DetailField}
      />
    );

    expect(
      screen.getByRole("button", {
        name: priorityTriggerLabel(Priority.High),
      })
    ).toHaveTextContent(priorityLabel(Priority.High));
  });
});
