import type { AgentComponentInvocationAnchor } from "@repo/api/src/types/agent-component-invocation";
import type { TurnActor } from "@repo/api/src/types/agent-session";
import type { ReactNode } from "react";
import type { TraceTextAnchor } from "./trace-comments";

export type GutterActorRenderer = (actor: TurnActor) => ReactNode;

export type SessionTraceRowRendererProps<TGroup> = {
  active?: boolean;
  group: TGroup;
  highlightAnchor?: TraceTextAnchor | null;
  invocationAnchor?: AgentComponentInvocationAnchor | null;
  onJump?: (row: number) => void;
  renderGutterActor?: GutterActorRenderer;
  selectionEnabled: boolean;
};
