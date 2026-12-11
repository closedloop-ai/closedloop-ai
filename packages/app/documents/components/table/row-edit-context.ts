"use client";

import type { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import type { Priority } from "@repo/api/src/types/common";
import type { ArtifactStatus } from "@repo/api/src/types/document";
import type { User } from "@repo/design-system/components/ui/user-select-popover";
import { createContext } from "react";

export type RowEditHandlers = {
  onUpdateAssignee?: (itemId: string, assigneeId: string | null) => void;
  onUpdatePriority?: (
    itemId: string,
    priority: Priority | null,
    surface?: ArtifactStatusEditSurface
  ) => void;
  onUpdateDueDate?: (
    itemId: string,
    date: Date | null,
    recoverableErrorOwner?: () => boolean
  ) => Promise<unknown> | undefined;
  onUpdateStatus?: (
    itemId: string,
    status: ArtifactStatus,
    surface: ArtifactStatusEditSurface
  ) => void;
  onUpdateTitle?: (
    itemId: string,
    title: string,
    expectedTitle: string
  ) => Promise<unknown> | undefined;
  teamMembers?: User[];
  parentTitle?: string;
  parentHref?: string | null;
  surfaceVariant?: "team" | "my-tasks";
};

export const RowEditContext = createContext<RowEditHandlers>({});
