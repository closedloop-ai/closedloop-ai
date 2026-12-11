import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import type { Meta, StoryObj } from "@storybook/react";
import type { ReactNode } from "react";
import { expect, within } from "storybook/test";
import { FeatureFlagPending } from "./feature-flag-pending";

const LOADING_PAGE = "Loading page";
const LOADING_TAGS = "Loading Tags";

const PendingGallery = () => (
  <div className="space-y-8">
    <Section
      description="What FeatureFlagRouteGate swaps in for a whole page it is replacing. Fills its parent, matching RouteChromeFallback's geometry."
      title="Route gate, full page"
    >
      <div className="flex h-64 flex-col">
        <FeatureFlagPending className="min-h-0 flex-1 p-4" label={LOADING_PAGE}>
          <Skeleton className="h-9 w-full" />
          <Skeleton className="min-h-64 w-full flex-1" />
        </FeatureFlagPending>
      </div>
    </Section>

    <Section
      description="The Settings Tags panel, nested under a header and a tab strip that both already rendered. Intrinsically sized, with no padding of its own."
      title="Settings Tags panel"
    >
      <FeatureFlagPending label={LOADING_TAGS}>
        <Skeleton className="h-9 w-64" />
        <Skeleton className="h-64 w-full" />
      </FeatureFlagPending>
    </Section>
  </div>
);

function Section({
  title,
  description,
  children,
}: Readonly<{ title: string; description: string; children: ReactNode }>) {
  return (
    <section className="space-y-3">
      <div>
        <h3 className="font-medium text-sm uppercase tracking-wide">{title}</h3>
        <p className="max-w-2xl text-muted-foreground text-xs">{description}</p>
      </div>
      {children}
    </section>
  );
}

const meta = {
  title: "Primitives v1.0/Feedback & Status/Feature Flag Pending",
  component: PendingGallery,
  tags: ["deprecated", "autodocs"],
} satisfies Meta<typeof PendingGallery>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: ({ canvasElement }) => {
    const canvas = within(canvasElement);

    for (const label of [LOADING_PAGE, LOADING_TAGS]) {
      const region = canvas.getByRole("status", { name: label });

      expect(region).not.toHaveAttribute("aria-busy");

      expect(region).toHaveTextContent(label);
    }
  },
};
