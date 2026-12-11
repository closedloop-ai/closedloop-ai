import { ARTIFACT_PRIORITY_SURFACES_FEATURE_FLAG_KEY } from "@repo/api/src/__tests__/support/retired-feature-flag-keys";

import { Priority } from "@repo/api/src/types/common";
import { ArtifactPriorityEditor } from "@repo/app/documents/components/artifact-priority/artifact-priority-editor";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import {
  ARTIFACT_PRIORITY_SUPPORT,
  type ArtifactPrioritySupport,
  ArtifactPrioritySurface,
  ArtifactPriorityVariant,
} from "@repo/app/shared/lib/artifact-priority-ownership";
import type { Meta, StoryObj } from "@storybook/react";
import { type ReactNode, useState } from "react";
import { expect, screen, userEvent, waitFor, within } from "storybook/test";

const ARTIFACT_SUPPORT =
  ARTIFACT_PRIORITY_SUPPORT[ArtifactPrioritySurface.Artifact];
const UNSUPPORTED_SUPPORT: ArtifactPrioritySupport = {
  adapter: "story",
  reason: "carries no priority",
  supported: false,
};

const CHAMPION = '[data-slot="artifact-priority"]';

const CHAMPION_UI_ADAPTER = createStaticFeatureFlagAdapter({
  enabledFlags: [],
});

const meta = {
  args: {
    priority: Priority.Low,
    support: ARTIFACT_SUPPORT,
    variant: ArtifactPriorityVariant.Editor,
  },
  component: ArtifactPriorityEditor,
  parameters: { layout: "padded" },
  tags: ["deprecated", "autodocs"],
  title: "Primitives v1.0/Data Display/Artifact Priority Editor",
} satisfies Meta<typeof ArtifactPriorityEditor>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Editable: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const trigger = canvas.getByRole("button", { name: "Priority: Low" });
    expect(trigger).toHaveAttribute("aria-haspopup", "menu");
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    await userEvent.click(trigger);
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Urgent" })
    );

    await waitFor(() =>
      expect(
        canvas.getByRole("button", { name: "Priority: Urgent" })
      ).toBeTruthy()
    );
  },
  render: () => <LiveRow caption="editable" />,
};

export const NotSupported: Story = {
  play: ({ canvasElement }) => {
    expect(within(canvasElement).queryByRole("button")).toBeNull();
    expect(canvasElement.querySelector(CHAMPION)).not.toBeNull();
  },
  render: () => (
    <LiveRow caption="unsupported surface" support={UNSUPPORTED_SUPPORT} />
  ),
};

export const ReadOnly: Story = {
  play: ({ canvasElement }) => {
    expect(within(canvasElement).queryAllByRole("button")).toHaveLength(0);
    expect(canvasElement.querySelectorAll(CHAMPION)).toHaveLength(2);
  },
  render: () => (
    <div className="space-y-2">
      <LiveRow caption="readOnly" readOnly />
      <LiveRow caption="no commit path" withCommitPath={false} />
    </div>
  ),
};

export const Disabled: Story = {
  play: ({ canvasElement }) => {
    expect(within(canvasElement).queryByRole("button")).toBeNull();
    expect(canvasElement.querySelector(CHAMPION)).not.toBeNull();
  },
  render: () => <LiveRow caption="disabled" disabled />,
};

export const WriteInFlight: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    expect(canvasElement.querySelector(CHAMPION)).not.toHaveAttribute(
      "aria-busy"
    );

    await userEvent.click(
      canvas.getByRole("button", { name: "Priority: Low" })
    );
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Urgent" })
    );

    await waitFor(() =>
      expect(canvasElement.querySelector(CHAMPION)).toHaveAttribute(
        "aria-busy",
        "true"
      )
    );
  },
  render: () => (
    <Gated>
      <LiveRow caption="write in flight" commit={unsettled} />
    </Gated>
  ),
};

const unsettled = () => new Promise<unknown>(() => undefined);

const accept = () => Promise.resolve({});

function Gated({ children }: { children: ReactNode }) {
  return (
    <FeatureFlagAdapterProvider adapter={CHAMPION_UI_ADAPTER}>
      {children}
    </FeatureFlagAdapterProvider>
  );
}

function LiveRow({
  caption,
  commit = accept,
  disabled,
  readOnly,
  support = ARTIFACT_SUPPORT,
  withCommitPath = true,
}: {
  caption: string;
  commit?: (priority: Priority | null) => Promise<unknown>;
  disabled?: boolean;
  readOnly?: boolean;
  support?: ArtifactPrioritySupport;
  withCommitPath?: boolean;
}) {
  const [priority, setPriority] = useState<Priority | null>(Priority.Low);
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
    <div className="flex items-center gap-4">
      <span className="w-40 shrink-0 text-muted-foreground text-xs">
        {caption}
      </span>
      <ArtifactPriorityEditor
        disabled={disabled}
        mutationActivity={pending}
        onSelect={withCommitPath ? onSelect : undefined}
        priority={priority}
        readOnly={readOnly}
        support={support}
        variant={ArtifactPriorityVariant.Editor}
      />
    </div>
  );
}
