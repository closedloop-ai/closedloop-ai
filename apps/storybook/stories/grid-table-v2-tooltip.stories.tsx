import { Button } from "@repo/design-system/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@repo/design-system/components/ui/grid-table-v2-tooltip";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, userEvent, waitFor, within } from "storybook/test";

const meta = {
  title: "Primitives v1.0/Overlays/Grid Table V2 Tooltip",
  component: TooltipContent,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof TooltipContent>;

export default meta;

type Story = StoryObj<typeof meta>;

const TRIGGER_LABEL = "Status";
const TOOLTIP_TEXT = "Lifecycle state reported by the collector";

const TOOLTIP_ARROW_SELECTOR = '[data-slot="tooltip-content"] svg';

const WRAPPER_CLASSES = ["border-border", "bg-popover", "px-2.5", "py-1.5"];

const CLIPPED_VALUE = "Reconciliation disposition pending review".repeat(2);

export const OnHover: Story = {
  render: () => <TooltipStory />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const trigger = canvas.getByRole("button", { name: TRIGGER_LABEL });

    await expect(openTooltip(canvasElement)).toBeNull();
    await expect(trigger).not.toHaveAttribute("aria-describedby");

    await userEvent.hover(trigger);
    await waitFor(() => {
      expect(openTooltip(canvasElement)).toHaveTextContent(TOOLTIP_TEXT);
    });

    await expect(
      canvasElement.ownerDocument.querySelector(TOOLTIP_ARROW_SELECTOR)
    ).toBeNull();

    for (const wrapperClass of WRAPPER_CLASSES) {
      await expect(openTooltip(canvasElement)).toHaveClass(wrapperClass);
    }

    await expect(trigger).toHaveAttribute("aria-describedby");

    await userEvent.keyboard("{Escape}");
    await waitFor(() => {
      expect(openTooltip(canvasElement)).toBeNull();
    });

    await expect(
      canvas.getByRole("button", { name: TRIGGER_LABEL })
    ).not.toHaveAttribute("aria-describedby");
  },
};

export const OnKeyboardFocus: Story = {
  render: () => <TooltipStory />,
  play: async ({ canvasElement }) => {
    await expect(openTooltip(canvasElement)).toBeNull();

    await userEvent.tab();
    await expect(
      within(canvasElement).getByRole("button", { name: TRIGGER_LABEL })
    ).toHaveFocus();
    await waitFor(() => {
      expect(openTooltip(canvasElement)).toHaveTextContent(TOOLTIP_TEXT);
    });
  },
};

export const WithArrow: Story = {
  render: () => <TooltipStory hideArrow={false} />,
  play: async ({ canvasElement }) => {
    await userEvent.hover(
      within(canvasElement).getByRole("button", { name: TRIGGER_LABEL })
    );
    await waitFor(() => {
      expect(
        canvasElement.ownerDocument.querySelector(TOOLTIP_ARROW_SELECTOR)
      ).not.toBeNull();
    });
  },
};

export const ClippedCellValue: Story = {
  render: () => <TooltipStory tooltipText={CLIPPED_VALUE} />,
  play: async ({ canvasElement }) => {
    await userEvent.hover(
      within(canvasElement).getByRole("button", { name: TRIGGER_LABEL })
    );
    await waitFor(() => {
      expect(openTooltip(canvasElement)).toHaveTextContent(CLIPPED_VALUE);
    });
  },
};

function openTooltip(canvasElement: HTMLElement): HTMLElement | null {
  return canvasElement.ownerDocument.querySelector<HTMLElement>(
    '[data-slot="tooltip-content"]'
  );
}

function TooltipStory({
  hideArrow,
  tooltipText = TOOLTIP_TEXT,
}: {
  hideArrow?: boolean;
  tooltipText?: string;
}) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-8">
      <TooltipProvider>
        <Tooltip delayDuration={0}>
          <TooltipTrigger asChild>
            <Button className="max-w-40 truncate" size="sm" variant="outline">
              {TRIGGER_LABEL}
            </Button>
          </TooltipTrigger>
          <TooltipContent hideArrow={hideArrow}>{tooltipText}</TooltipContent>
        </Tooltip>
      </TooltipProvider>
    </main>
  );
}
