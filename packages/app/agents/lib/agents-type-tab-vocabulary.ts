import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { LayersIcon } from "lucide-react";
import type { AgentsTypeTabOption } from "../components/workspace/agents-type-tab-strip";
import { type AgentsTypeTabValue, ALL_TYPES } from "./agents-empty-state-copy";
import { KIND_ORDER, kindMeta } from "./component-meta";

const SCOPED_OUT_KINDS: ReadonlySet<AgentComponentKind> =
  new Set<AgentComponentKind>([
    AgentComponentKind.Workflow,
    AgentComponentKind.Config,
    AgentComponentKind.Orchestration,
  ]);

export const AGENTS_TYPE_TAB_CORE_KINDS: readonly AgentComponentKind[] =
  KIND_ORDER.filter((kind) => !SCOPED_OUT_KINDS.has(kind));

export const AGENTS_TYPE_TAB_OPTIONS: readonly AgentsTypeTabOption[] = [
  { value: ALL_TYPES, label: "All", icon: LayersIcon },
  ...AGENTS_TYPE_TAB_CORE_KINDS.map((kind) => ({
    value: kind,
    label: kindMeta(kind).plural,
    icon: kindMeta(kind).icon,
  })),
];

export const AGENTS_TYPE_TAB_VALUES: readonly AgentsTypeTabValue[] = [
  ALL_TYPES,
  ...AGENTS_TYPE_TAB_CORE_KINDS,
];
