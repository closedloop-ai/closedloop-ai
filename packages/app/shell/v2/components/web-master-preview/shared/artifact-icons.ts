import {
  BotIcon,
  FileIcon,
  GitBranchIcon,
  HistoryIcon,
  Layers2Icon,
  ListFilterIcon,
  type LucideIcon,
  PanelsTopLeftIcon,
  SquareCheckIcon,
} from "lucide-react";

export const ArtifactTypeIcons = {
  Agent: BotIcon,
  Branch: GitBranchIcon,
  Document: FileIcon,
  Issue: SquareCheckIcon,
  Prototype: PanelsTopLeftIcon,
  Session: HistoryIcon,
} as const satisfies Record<string, LucideIcon>;

export const GenericArtifactIcon = Layers2Icon;

export const TableFilterIcon = ListFilterIcon;
