import { LossClass } from "@repo/api/src/types/session-analytics";

export const LOSS_CLASS_BAR_CLASS: Record<LossClass | "productive", string> = {
  productive: "bg-muted-foreground/25",
  [LossClass.Actionable]: "bg-chart-1",
  [LossClass.Systemic]: "bg-chart-2",
  [LossClass.Unattributed]: "bg-chart-3",
};
