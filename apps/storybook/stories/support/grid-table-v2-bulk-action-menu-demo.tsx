import {
  TableBulkActionMenu,
  type TableBulkActionOption,
} from "@repo/design-system/components/ui/table-bulk-actions";
import { CircleDotIcon, FlagIcon } from "lucide-react";
import { useState } from "react";

const BULK_MENU_ICONS = {
  status: <CircleDotIcon aria-hidden="true" className="size-4" />,
  priority: <FlagIcon aria-hidden="true" className="size-4" />,
} as const;

export const BULK_MENU_OPTIONS: TableBulkActionOption[] = [
  { id: "backlog", label: "Backlog" },
  { id: "in-progress", label: "In progress" },
  { id: "done", label: "Done" },
];

export type BulkActionMenuArgs = {
  disabled: boolean;
  icon: keyof typeof BULK_MENU_ICONS;
  label: string;
  options: TableBulkActionOption[];
};

export const BULK_MENU_ARG_TYPES = {
  disabled: { control: "boolean" },
  icon: { control: "select", options: ["status", "priority"] },
  label: { control: "text" },
  options: { control: "object" },
} as const;

export function BulkActionMenuDemo({
  disabled,
  icon,
  label,
  options,
}: BulkActionMenuArgs) {
  const [chosen, setChosen] = useState("none");
  return (
    <div className="flex items-center gap-3 p-6">
      <TableBulkActionMenu
        disabled={disabled}
        icon={BULK_MENU_ICONS[icon]}
        label={label}
        options={options}
        selectOption={(option) => {
          setChosen(option.id);
          return Promise.resolve(true);
        }}
      />
      <output aria-label="Chosen option">{chosen}</output>
    </div>
  );
}
