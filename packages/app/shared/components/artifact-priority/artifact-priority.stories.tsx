import { Priority } from "@repo/api/src/types/common";
import { ArtifactPriorityVariant } from "@repo/app/shared/lib/artifact-priority-ownership";
import type { Meta, StoryObj } from "@storybook/react";
import type { ReactNode } from "react";
import { expect, within } from "storybook/test";
import { ArtifactPriority } from "./artifact-priority";

const CHAMPION = '[data-slot="artifact-priority"]';

const ROW_VALUES: readonly (string | null)[] = [
  Priority.Urgent,
  Priority.High,
  Priority.Medium,
  Priority.Low,
  null,
  "BLOCKER",
];

const VariantGallery = () => (
  <div className="space-y-2">
    {Object.values(ArtifactPriorityVariant).map((variant) => (
      <Row caption={variant} key={variant}>
        <ArtifactPriority priority={Priority.High} variant={variant} />
      </Row>
    ))}
  </div>
);

const SkewGallery = () => (
  <div className="space-y-2">
    {Object.values(ArtifactPriorityVariant).map((variant) => (
      <Row caption={variant} key={variant}>
        <ArtifactPriority priority="BLOCKER" variant={variant} />
      </Row>
    ))}
  </div>
);

const ValueGallery = () => (
  <div className="space-y-2">
    {ROW_VALUES.map((priority) => (
      <Row caption={priority ?? "null (no priority)"} key={priority ?? "null"}>
        <ArtifactPriority
          priority={priority}
          variant={ArtifactPriorityVariant.Label}
        />
      </Row>
    ))}
  </div>
);

const StateGallery = () => (
  <div className="space-y-2">
    <Row caption="loading">
      <ArtifactPriority
        loadingLabel="Loading priority"
        priority={Priority.High}
        state="loading"
        variant={ArtifactPriorityVariant.Label}
      />
    </Row>
    <Row caption="error">
      <ArtifactPriority
        errorLabel="Could not load"
        priority={Priority.High}
        state="error"
        variant={ArtifactPriorityVariant.Label}
      />
    </Row>
    <Row caption="disabled">
      <ArtifactPriority
        disabled
        priority={Priority.High}
        variant={ArtifactPriorityVariant.Label}
      />
    </Row>
    <Row caption="selected">
      <ArtifactPriority
        priority={Priority.High}
        selected
        variant={ArtifactPriorityVariant.Label}
      />
    </Row>
    <Row caption="focus-visible">
      <ArtifactPriority
        focusVisible
        priority={Priority.High}
        variant={ArtifactPriorityVariant.Label}
      />
    </Row>
    <ActivityRows />
  </div>
);

const meta = {
  component: ArtifactPriority,
  parameters: { layout: "padded" },
  title: "Composites v1.0/App Shell/Artifact Priority",
  tags: ["deprecated"],
} satisfies Meta<typeof ArtifactPriority>;

export default meta;

type Story = StoryObj<typeof meta>;

export const EveryVariant: Story = {
  args: { priority: Priority.High, variant: ArtifactPriorityVariant.Label },
  render: () => <VariantGallery />,
};

export const EveryValue: Story = {
  args: { priority: Priority.High, variant: ArtifactPriorityVariant.Label },
  render: () => <ValueGallery />,
};

export const UnknownMember: Story = {
  args: { priority: "BLOCKER", variant: ArtifactPriorityVariant.Label },
  render: () => <SkewGallery />,
};

export const States: Story = {
  args: { priority: Priority.High, variant: ArtifactPriorityVariant.Label },
  play: ({ canvasElement }) => {
    expect(markForCaption(canvasElement, "editing")).toHaveAttribute(
      "data-editing",
      "true"
    );
    expect(markForCaption(canvasElement, "mutation activity")).toHaveAttribute(
      "aria-busy",
      "true"
    );
  },
  render: () => <StateGallery />,
};

function Row({ caption, children }: { caption: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-4">
      <span className="w-40 shrink-0 text-muted-foreground text-xs">
        {caption}
      </span>
      {children}
    </div>
  );
}

function ActivityRows() {
  return (
    <>
      <Row caption="editing">
        <ArtifactPriority
          editing
          priority={Priority.High}
          variant={ArtifactPriorityVariant.Label}
        />
      </Row>
      <Row caption="mutation activity">
        <ArtifactPriority
          mutationActivity
          priority={Priority.High}
          variant={ArtifactPriorityVariant.Label}
        />
      </Row>
    </>
  );
}

function markForCaption(root: HTMLElement, caption: string): Element {
  const mark = within(root)
    .getByText(caption)
    .parentElement?.querySelector(CHAMPION);
  if (!mark) {
    throw new Error(`the "${caption}" row rendered no priority mark`);
  }
  return mark;
}
