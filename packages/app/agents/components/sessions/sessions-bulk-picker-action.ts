import { toast } from "@repo/design-system/components/ui/sonner";
import type {
  TableBulkActionDescriptor,
  TableBulkActionOption,
  TableBulkSelectionControls,
} from "@repo/design-system/components/ui/table-bulk-actions";
import { TableBulkActionUndo } from "@repo/design-system/components/ui/table-bulk-actions";
import type { ReactNode } from "react";

export type SessionsBulkActionOption = {
  id: string;
  label: string;
  content?: ReactNode;
};

export type SessionsBulkUndo = () => Promise<void> | void;

export type SessionsBulkCommandOutcome = {
  undo: SessionsBulkUndo;
  succeededIds: readonly string[];
  failedIds: readonly string[];
  appliedMessage?: string | null;
};

export type SessionsBulkActionCommand = {
  options: readonly SessionsBulkActionOption[];
  onApply: (
    rowIds: readonly string[],
    option: SessionsBulkActionOption
  ) =>
    | Promise<SessionsBulkUndo | SessionsBulkCommandOutcome>
    | SessionsBulkUndo
    | SessionsBulkCommandOutcome;
  onCreateOption?: (
    label: string
  ) => Promise<SessionsBulkActionOption> | SessionsBulkActionOption;
  failureLabel?: (option: SessionsBulkActionOption) => string | undefined;
};

export function sessionsBulkPickerAction({
  command,
  icon,
  id,
  label,
}: {
  command: SessionsBulkActionCommand;
  icon: ReactNode;
  id: string;
  label: string;
}): TableBulkActionDescriptor {
  const create = command.onCreateOption;
  return {
    emptyLabel: "No matches",
    icon,
    id,
    kind: "picker",
    undo: TableBulkActionUndo.Supported,
    label,
    onSelect: (rowIds, option, selection) =>
      applyBulkCommand({ command, label, option, rowIds, selection }),
    options: command.options,
    search: {
      label: `Search ${label.toLowerCase()}`,
      placeholder: "Search...",
    },
    ...(create
      ? {
          createOptionLabel: (query: string) => `Create “${query}”`,
          onCreateOption: async (
            query: string,
            rowIds: readonly string[],
            selection: TableBulkSelectionControls
          ) => {
            try {
              const option = await create(query);
              if (!option) {
                return false;
              }
              return await applyBulkCommand({
                command,
                label,
                option,
                rowIds,
                selection,
              });
            } catch {
              toast.error(`Couldn't create ${label.toLowerCase()}`);
              return false;
            }
          },
        }
      : {}),
  };
}

async function applyBulkCommand({
  command,
  label,
  option,
  rowIds,
  selection,
}: {
  command: SessionsBulkActionCommand;
  label: string;
  option: TableBulkActionOption;
  rowIds: readonly string[];
  selection: TableBulkSelectionControls;
}): Promise<boolean> {
  const picked = { id: option.id, label: option.label };
  const failureLabel = (command.failureLabel?.(picked) ?? label).toLowerCase();
  try {
    const applied = await command.onApply(rowIds, picked);
    const { undo, succeededIds, failedIds, appliedMessage } =
      typeof applied === "function"
        ? {
            undo: applied,
            succeededIds: rowIds,
            failedIds: [],
            appliedMessage: undefined,
          }
        : applied;
    const message =
      appliedMessage === undefined
        ? `${label} applied to ${succeededIds.length} sessions`
        : appliedMessage;
    if (succeededIds.length === 0 || message === null) {
      toast.error(`Couldn't ${failureLabel}`);
      selection.retain(failedIds);
      return false;
    }
    toast.success(message, {
      action: {
        label: "Undo",
        onClick: () =>
          Promise.resolve(undo()).catch(() =>
            toast.error(`Couldn't undo ${failureLabel}`)
          ),
      },
    });
    if (failedIds.length > 0) {
      toast.error(`Couldn't ${failureLabel}`);
      selection.retain(failedIds);
      return false;
    }
    selection.clear();
    return true;
  } catch {
    toast.error(`Couldn't ${failureLabel}`);
    return false;
  }
}
