"use client";

import {
  type AgentComponent,
  AgentComponentKind,
  Harness,
  SourceType,
} from "@repo/api/src/types/agent-component";
import { labelize } from "@repo/api/src/utils/string";
import { useFeatureFlagEnabledOptional } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import type { BadgeProps } from "@repo/design-system/components/ui/badge";
import { Badge } from "@repo/design-system/components/ui/badge";
import { GridEmptyValue } from "@repo/design-system/components/ui/grid-table";
import {
  BookMarkedIcon,
  BotIcon,
  FolderGitIcon,
  HammerIcon,
  HardDriveIcon,
  LayersIcon,
  type LucideIcon,
  NetworkIcon,
  PlugIcon,
  TerminalIcon,
  WebhookIcon,
  WorkflowIcon,
  WrenchIcon,
} from "lucide-react";
import { AGENTS_SOURCE_PROVENANCE_FEATURE_FLAG_KEY } from "../../shared/lib/feature-flags";

export type BadgeVariant = BadgeProps["variant"];

type KindMeta = {
  icon: LucideIcon;
  label: string;
  plural: string;
  variant: BadgeVariant;
};

export const KIND_META: Record<AgentComponentKind, KindMeta> = {
  [AgentComponentKind.Subagent]: {
    icon: BotIcon,
    label: "Agent",
    plural: "Agents",
    variant: "accent",
  },
  [AgentComponentKind.Command]: {
    icon: TerminalIcon,
    label: "Command",
    plural: "Commands",
    variant: "secondary",
  },
  [AgentComponentKind.Skill]: {
    icon: HammerIcon,
    label: "Skill",
    plural: "Skills",
    variant: "info",
  },
  [AgentComponentKind.Workflow]: {
    icon: WorkflowIcon,
    label: "Workflow",
    plural: "Workflows",
    variant: "default",
  },
  [AgentComponentKind.Mcp]: {
    icon: PlugIcon,
    label: "MCP tool",
    plural: "MCPs",
    variant: "warning",
  },
  [AgentComponentKind.Hook]: {
    icon: WebhookIcon,
    label: "Hook",
    plural: "Hooks",
    variant: "success",
  },
  [AgentComponentKind.Config]: {
    icon: BookMarkedIcon,
    label: "Memory & config",
    plural: "Memory & config",
    variant: "outline",
  },
  [AgentComponentKind.Plugin]: {
    icon: LayersIcon,
    label: "Plugin",
    plural: "Plugins",
    variant: "secondary",
  },
  [AgentComponentKind.Tool]: {
    icon: WrenchIcon,
    label: "Tool",
    plural: "Tools",
    variant: "muted",
  },
  [AgentComponentKind.Orchestration]: {
    icon: NetworkIcon,
    label: "Orchestration",
    plural: "Orchestration",
    variant: "muted",
  },
};

export function kindMeta(kind: string): KindMeta {
  const known = KIND_META[kind as AgentComponentKind];
  if (known) {
    return known;
  }
  const label = labelize(kind);
  return {
    icon: HardDriveIcon,
    label,
    plural: `${label}s`,
    variant: "outline",
  };
}

export const KIND_ORDER: readonly AgentComponentKind[] = [
  AgentComponentKind.Subagent,
  AgentComponentKind.Command,
  AgentComponentKind.Skill,
  AgentComponentKind.Workflow,
  AgentComponentKind.Plugin,
  AgentComponentKind.Mcp,
  AgentComponentKind.Tool,
  AgentComponentKind.Orchestration,
  AgentComponentKind.Hook,
  AgentComponentKind.Config,
];

export const HARNESS_META: Record<
  Harness,
  { label: string; variant: BadgeVariant }
> = {
  [Harness.Claude]: { label: "Claude", variant: "accent" },
  [Harness.Codex]: { label: "Codex", variant: "secondary" },
  [Harness.Opencode]: { label: "OpenCode", variant: "muted" },
  [Harness.Both]: { label: "Multiple harnesses", variant: "info" },
};

const PACK_COLORS: Record<string, string> = {
  code: "#41A3FF",
  "code-review": "#6366F1",
  bootstrap: "#1F8A5B",
  platform: "#C08A2F",
};

const USER_COLORS: Record<string, string> = {
  "Maya Chen": "#e11d48",
  "Devon Park": "#6366f1",
  "Sasha Ortiz": "#10b981",
  "Imani Reid": "#f59e0b",
  "Kenji Tan": "#8b5cf6",
  "Ada Nunez": "#0891b2",
};

const SOURCE_ICON: Record<
  Exclude<SourceType, "pack">,
  { icon: LucideIcon; title: string }
> = {
  [SourceType.Repo]: { icon: FolderGitIcon, title: "Checked into a repo" },
  [SourceType.Local]: { icon: HardDriveIcon, title: "Local, builder-specific" },
  [SourceType.Server]: { icon: PlugIcon, title: "MCP server" },
  [SourceType.Scope]: { icon: LayersIcon, title: "Config scope" },
};

export const isObservedKind = (kind: AgentComponentKind): boolean =>
  kind === AgentComponentKind.Subagent ||
  kind === AgentComponentKind.Command ||
  kind === AgentComponentKind.Skill ||
  kind === AgentComponentKind.Workflow ||
  kind === AgentComponentKind.Mcp ||
  kind === AgentComponentKind.Plugin;

export const PROMPT_KINDS: ReadonlySet<AgentComponentKind> =
  new Set<AgentComponentKind>([
    AgentComponentKind.Subagent,
    AgentComponentKind.Command,
    AgentComponentKind.Skill,
  ]);

export const hasVersionHistoryAffordance = (
  kind: AgentComponentKind
): boolean => PROMPT_KINDS.has(kind) && isObservedKind(kind);

export const NUMBER_FORMAT = new Intl.NumberFormat("en-US");

export const KindBadge = ({ kind }: { kind: AgentComponentKind }) => (
  <Badge variant={kindMeta(kind).variant}>{kindMeta(kind).label}</Badge>
);

export const KindLabel = ({ kind }: { kind: AgentComponentKind }) => {
  const meta = kindMeta(kind);
  const Icon = meta.icon;

  return (
    <span className="flex min-w-0 items-center gap-1.5 font-medium text-muted-foreground text-xs">
      <Icon aria-hidden="true" className="size-3.5 shrink-0" />
      <span className="truncate">{meta.label}</span>
    </span>
  );
};

export const STATUS_DOT_TONE: Record<"active" | "new", string> = {
  active: "var(--primary)",
  new: "var(--success)",
};

export type StatusDotTone = keyof typeof STATUS_DOT_TONE;

export const StatusDot = ({
  tone,
  label,
  testId,
}: {
  tone: StatusDotTone;
  label: string;
  testId?: string;
}) => (
  <span
    aria-label={label}
    className="size-1.5 shrink-0 rounded-full"
    data-testid={testId}
    role="img"
    style={{
      backgroundColor: STATUS_DOT_TONE[tone],
      animation: "ob-pulse 1.1s ease-in-out infinite",
    }}
    title={label}
  />
);

const NEW_DISCOVERY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export const isNewlyDiscovered = (
  firstSeenAt: string,
  now: number = Date.now()
): boolean => {
  const seen = Date.parse(firstSeenAt);
  if (Number.isNaN(seen)) {
    return false;
  }
  const age = now - seen;
  return age >= 0 && age <= NEW_DISCOVERY_WINDOW_MS;
};

export const NewDot = () => (
  <StatusDot
    label="Discovered in the last 7 days"
    testId="agent-new-dot"
    tone="new"
  />
);

export const NO_SOURCE_RECORDED_TITLE = "No source recorded";

const SourceValue = ({
  source,
  sourceType,
}: {
  source: string;
  sourceType: SourceType;
}) => {
  if (sourceType === SourceType.Pack) {
    return (
      <span className="flex min-w-0 items-center gap-1.5 text-sm">
        <span
          aria-hidden="true"
          className="size-2 shrink-0 rounded-full"
          style={{ backgroundColor: PACK_COLORS[source] ?? "#94a3b8" }}
        />
        <span className="truncate">{source}</span>
      </span>
    );
  }
  const meta = SOURCE_ICON[sourceType as Exclude<SourceType, "pack">];
  const Icon = meta.icon;
  return (
    <span
      className="flex min-w-0 items-center gap-1.5 text-muted-foreground text-sm"
      title={meta.title}
    >
      <Icon className="size-3.5 shrink-0" />
      <span className="truncate">{source}</span>
    </span>
  );
};

export const SourceLabel = ({ component }: { component: AgentComponent }) => {
  const provenanceHonestyEnabled = useFeatureFlagEnabledOptional(
    AGENTS_SOURCE_PROVENANCE_FEATURE_FLAG_KEY
  );
  const honest = component.honestSource;

  if (provenanceHonestyEnabled && honest) {
    if (honest.hasProvenance && honest.source !== null) {
      return (
        <SourceValue source={honest.source} sourceType={honest.sourceType} />
      );
    }
    return <GridEmptyValue title={NO_SOURCE_RECORDED_TITLE} />;
  }

  return (
    <SourceValue source={component.source} sourceType={component.sourceType} />
  );
};

const initialsOf = (name: string): string =>
  name
    .split(" ")
    .map((part) => part.charAt(0))
    .join("")
    .slice(0, 2);

export const CollaboratorStack = ({
  users,
  max = 4,
  singleAsText = false,
}: {
  users: readonly string[];
  max?: number;
  singleAsText?: boolean;
}) => {
  if (users.length === 0) {
    return <span className="text-muted-foreground">—</span>;
  }
  if (singleAsText && users.length === 1) {
    return <span className="truncate">{users[0]}</span>;
  }
  const shown = users.slice(0, max);
  const extra = users.length - shown.length;
  return (
    <div aria-label={users.join(", ")} className="flex items-center" role="img">
      {shown.map((user, index) => (
        <span
          aria-hidden="true"
          className="-ml-1.5 flex size-6 items-center justify-center rounded-full border-2 border-background font-medium text-[9px] text-white first:ml-0"
          key={user}
          style={{
            backgroundColor: USER_COLORS[user] ?? "#8a8f98",
            zIndex: shown.length - index,
          }}
          title={user}
        >
          {initialsOf(user)}
        </span>
      ))}
      {extra > 0 ? (
        <span
          aria-hidden="true"
          className="-ml-1.5 flex size-6 items-center justify-center rounded-full border-2 border-background bg-muted font-medium text-[9px] text-muted-foreground"
        >
          +{extra}
        </span>
      ) : null}
    </div>
  );
};
