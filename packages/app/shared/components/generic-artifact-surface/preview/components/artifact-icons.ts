import { DocumentType } from "@repo/api/src/types/document";
import {
  BotIcon,
  FileIcon,
  GitBranchIcon,
  HistoryIcon,
  Layers2Icon,
  ListFilterIcon,
  type LucideIcon,
  PanelsTopLeftIcon,
  RocketIcon,
  SquareCheckIcon,
} from "lucide-react";

export const ArtifactTypeIcons = {
  Agent: BotIcon,
  Branch: GitBranchIcon,
  Document: FileIcon,
  Deployment: RocketIcon,
  Issue: SquareCheckIcon,
  Prototype: PanelsTopLeftIcon,
  Session: HistoryIcon,
} as const satisfies Record<string, LucideIcon>;

export const GenericArtifactIcon = Layers2Icon;

export const TableFilterIcon = ListFilterIcon;

export function documentTypeIcon(documentType: DocumentType): LucideIcon {
  return documentType === DocumentType.Feature
    ? ArtifactTypeIcons.Issue
    : ArtifactTypeIcons.Document;
}
