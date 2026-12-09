"use client";

import type { CustomFieldWithOptions } from "@repo/api/src/types/custom-field";
import type { User } from "@repo/api/src/types/user";
import { UserLink } from "@repo/app/shared/components/user-link";
import { formatRelativeTime } from "@repo/app/shared/lib/date-utils";
import {
  getUserDisplayName,
  getUserInitials,
} from "@repo/app/shared/lib/user-utils";
import { Badge } from "@repo/design-system/components/ui/badge";
import { Button } from "@repo/design-system/components/ui/button";
import type { Column } from "@repo/design-system/components/ui/data-table";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@repo/design-system/components/ui/dropdown-menu";
import { PersonAvatar } from "@repo/design-system/components/ui/person-avatar";
import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import { MoreHorizontalIcon } from "lucide-react";
import { ENTITY_TYPE_LABELS, FIELD_TYPE_LABELS } from "./constants";

export const CustomFieldAuthorLookup = {
  Ready: "ready",
  Pending: "pending",
  Unavailable: "unavailable",
} as const;

export type CustomFieldAuthorLookup =
  (typeof CustomFieldAuthorLookup)[keyof typeof CustomFieldAuthorLookup];

const UNRESOLVED_AUTHOR_LABEL: Record<CustomFieldAuthorLookup, string> = {
  [CustomFieldAuthorLookup.Ready]: "Unknown",
  [CustomFieldAuthorLookup.Pending]: "",
  [CustomFieldAuthorLookup.Unavailable]: "Unavailable",
};

function CreatedByCell({
  createdById,
  user,
  authorLookup,
}: {
  createdById: string | null;
  user: User | undefined;
  authorLookup: CustomFieldAuthorLookup;
}) {
  if (createdById === null) {
    return <span className="text-muted-foreground text-sm">—</span>;
  }
  if (!user) {
    if (authorLookup === CustomFieldAuthorLookup.Pending) {
      return <Skeleton className="h-4 w-24" />;
    }
    return (
      <span className="text-muted-foreground text-sm">
        {UNRESOLVED_AUTHOR_LABEL[authorLookup]}
      </span>
    );
  }

  const name = getUserDisplayName(user);
  const initials = getUserInitials(user.firstName, user.lastName);

  return (
    <div className="flex items-center gap-2">
      <PersonAvatar
        avatarUrl={user.avatarUrl}
        className="size-6"
        fallbackClassName="text-[10px]"
        imageAlt={name}
        initials={initials}
        name={name}
      />
      <UserLink className="text-sm hover:underline" userId={user.id}>
        {name}
      </UserLink>
    </div>
  );
}

export type CustomFieldActionsMenuProps = {
  field: CustomFieldWithOptions;
  onEdit: (field: CustomFieldWithOptions) => void;
  onDelete: (field: CustomFieldWithOptions) => void;
};

export function CustomFieldActionsMenu({
  field,
  onEdit,
  onDelete,
}: Readonly<CustomFieldActionsMenuProps>) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="icon-sm" variant="ghost">
          <MoreHorizontalIcon className="h-4 w-4" />
          <span className="sr-only">Open actions menu</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => onEdit(field)}>Edit</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={() => onDelete(field)}
          variant="destructive"
        >
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export type BuildCustomFieldColumnsOptions = {
  authorLookup?: CustomFieldAuthorLookup;
};

export function buildCustomFieldColumns(
  userMap: ReadonlyMap<string, User>,
  {
    authorLookup = CustomFieldAuthorLookup.Ready,
  }: Readonly<BuildCustomFieldColumnsOptions> = {}
): Column<CustomFieldWithOptions>[] {
  return [
    {
      key: "name",
      header: "Name",
      render: (field) => <span className="font-medium">{field.name}</span>,
    },
    {
      key: "fieldType",
      header: "Type",
      render: (field) => (
        <Badge variant="secondary">{FIELD_TYPE_LABELS[field.fieldType]}</Badge>
      ),
    },
    {
      key: "entityTypes",
      header: "Used in",
      render: (field) => {
        if (!field.entityTypes || field.entityTypes.length === 0) {
          return <span className="text-muted-foreground text-sm">—</span>;
        }
        return (
          <div className="flex flex-wrap gap-1">
            {field.entityTypes.map((t) => (
              <Badge key={t} variant="outline">
                {ENTITY_TYPE_LABELS[t]}
              </Badge>
            ))}
          </div>
        );
      },
    },
    {
      key: "createdById",
      header: "Created by",
      render: (field) => (
        <CreatedByCell
          authorLookup={authorLookup}
          createdById={field.createdById}
          user={field.createdById ? userMap.get(field.createdById) : undefined}
        />
      ),
    },
    {
      key: "createdAt",
      header: "Created",
      render: (field) => (
        <span className="text-muted-foreground text-sm">
          {formatRelativeTime(field.createdAt)}
        </span>
      ),
    },
  ];
}
