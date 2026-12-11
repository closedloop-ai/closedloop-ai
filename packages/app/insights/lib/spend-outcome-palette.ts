import { SpendOutcome } from "@closedloop-ai/loops-api/insights";
import { DonutSliceTexture } from "@repo/design-system/components/ui/donut-slice-textures";

export const SPEND_OUTCOME_COLORS: Readonly<Record<string, string>> = {
  [SpendOutcome.Clean]: "var(--success)",
  [SpendOutcome.Errored]: "var(--destructive)",
  [SpendOutcome.Running]: "var(--info)",
  [SpendOutcome.Unknown]: "var(--muted-foreground)",
};

export const SPEND_OUTCOME_TEXTURES: Readonly<
  Record<SpendOutcome, DonutSliceTexture>
> = {
  [SpendOutcome.Clean]: DonutSliceTexture.Solid,
  [SpendOutcome.Errored]: DonutSliceTexture.Diagonal,
  [SpendOutcome.Running]: DonutSliceTexture.Crosshatch,
  [SpendOutcome.Unknown]: DonutSliceTexture.Dots,
};

export const SPEND_OUTCOME_TEXTURE_MARK_COLORS: Readonly<
  Partial<Record<SpendOutcome, string>>
> = {};

export const SPEND_OUTCOME_ZERO_MESSAGE = "No AI spend in this period";
