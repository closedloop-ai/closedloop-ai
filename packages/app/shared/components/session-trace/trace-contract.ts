import type { MentionComposer } from "@repo/app/shared/components/mention-composer";
import type { ComponentProps, ComponentType } from "react";
import type { TraceTextAnchor } from "./trace-comments";

export type TraceMentionComposer = ComponentType<
  Omit<ComponentProps<typeof MentionComposer>, "members">
>;

export type SessionTraceHandle = {
  scrollToRow(row: number): void;
  revealRow(row: number): boolean;
};

export type TraceSelectionDraft = {
  anchor: TraceTextAnchor;
  position: { x: number; y: number };
  mode: "affordance" | "composer";
};

export type TraceTextHighlight =
  | { kind: "exact"; startOffset: number; endOffset: number }
  | { kind: "row" };
