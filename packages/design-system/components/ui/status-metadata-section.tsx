"use client";

import { Label } from "@closedloop-ai/design-system/components/ui/label";
import { MetadataSection } from "@closedloop-ai/design-system/components/ui/metadata-panel";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@closedloop-ai/design-system/components/ui/select";
import {
  type User,
  UserSelectPopover,
} from "@closedloop-ai/design-system/components/ui/user-select-popover";
import { type ReactNode, useId } from "react";

type StatusMetadataOption = {
  value: string;
  label: string;
  icon: ReactNode;
};

export type StatusMetadataControlFieldProps = Readonly<{
  ariaLabel: string;
  id: string;
}>;

export type StatusMetadataSectionProps = {
  status: string;
  assignee: User | null;
  teamMembers: User[];
  onStatusChange: (status: string) => void;
  onAssigneeChange: (user: User | null) => void;
  options: StatusMetadataOption[];
  statusControl?: (props: StatusMetadataControlFieldProps) => ReactNode;
  className?: string;
  layout?: "horizontal" | "vertical";
};

export function StatusMetadataSection({
  status,
  assignee,
  teamMembers,
  onStatusChange,
  onAssigneeChange,
  options,
  statusControl,
  className,
  layout = "vertical",
}: Readonly<StatusMetadataSectionProps>) {
  const statusId = useId();
  const resolvedStatusControl = statusControl?.({
    ariaLabel: statusMetadataAriaLabel(options, status),
    id: statusId,
  });

  const content =
    layout === "horizontal" ? (
      <>
        {resolvedStatusControl ? (
          <span className="inline-flex min-h-8 items-center rounded-md border border-input-border bg-input px-1 dark:bg-input">
            {resolvedStatusControl}
          </span>
        ) : (
          <StatusMetadataSelect
            onStatusChange={onStatusChange}
            options={options}
            status={status}
          />
        )}
        <UserSelectPopover
          ariaLabel="Assignee"
          className="h-8 w-auto min-w-[7rem] px-3"
          disabled={teamMembers.length === 0}
          onSelect={onAssigneeChange}
          placeholder="Select assignee..."
          users={teamMembers}
          value={assignee}
        />
      </>
    ) : (
      <>
        <div className="space-y-2">
          <Label htmlFor={statusId}>Status</Label>
          {resolvedStatusControl ?? (
            <Select onValueChange={onStatusChange} value={status}>
              <SelectTrigger
                className="min-w-0 justify-start bg-transparent hover:bg-transparent dark:bg-transparent dark:hover:bg-transparent [&>:last-child]:hidden"
                id={statusId}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>{statusMetadataOptionItems(options)}</SelectContent>
            </Select>
          )}
        </div>
        <div className="space-y-2">
          <Label>Assignee</Label>
          <UserSelectPopover
            ariaLabel="Assignee"
            className="bg-transparent hover:bg-transparent dark:bg-transparent dark:hover:bg-transparent"
            disabled={teamMembers.length === 0}
            onSelect={onAssigneeChange}
            placeholder="Select assignee..."
            users={teamMembers}
            value={assignee}
          />
        </div>
      </>
    );

  return (
    <MetadataSection className={className} layout={layout}>
      {content}
    </MetadataSection>
  );
}

export function StatusMetadataSelect({
  disabled,
  onStatusChange,
  options,
  status,
}: Readonly<{
  disabled?: boolean;
  onStatusChange: (status: string) => void;
  options: StatusMetadataOption[];
  status: string;
}>) {
  return (
    <Select disabled={disabled} onValueChange={onStatusChange} value={status}>
      <SelectTrigger
        aria-label={statusMetadataAriaLabel(options, status)}
        className="min-w-0 justify-start gap-1 [&>:last-child]:hidden"
        size="sm"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>{statusMetadataOptionItems(options)}</SelectContent>
    </Select>
  );
}

function statusMetadataAriaLabel(
  options: StatusMetadataOption[],
  status: string
): string {
  const label =
    options.find((option) => option.value === status)?.label ?? status;
  return `Status: ${label}`;
}

function statusMetadataOptionItems(options: StatusMetadataOption[]) {
  return options.map((statusOption) => (
    <SelectItem key={statusOption.value} value={statusOption.value}>
      <span className="inline-flex items-center gap-1.5">
        {statusOption.icon}
        {statusOption.label}
      </span>
    </SelectItem>
  ));
}
