"use client";

import * as React from "react";
import { UserPlusIcon } from "lucide-react";
import { cn } from "@closedloop-ai/design-system/lib/utils";
import { Button } from "@closedloop-ai/design-system/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@closedloop-ai/design-system/components/ui/popover";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@closedloop-ai/design-system/components/ui/command";
import { PersonAvatar } from "@closedloop-ai/design-system/components/ui/person-avatar";
import { avatarInitial } from "./avatar";

export interface User {
  id: string;
  name: string;
  email?: string;
  avatarUrl?: string;
  initials?: string;
}

interface UserSelectPopoverProps {
  value?: User | null;
  onSelect: (user: User | null) => void;
  users: User[];
  placeholder?: string;
  iconOnly?: boolean;
  trigger?: React.ReactNode;
  disabled?: boolean;
  className?: string;
  id?: string;
  ariaLabel?: string;
  isLoading?: boolean;
  clearable?: boolean;
}

function getInitials(name: string): string {
  return avatarInitial(name);
}

function UserSelectPopover({
  value,
  onSelect,
  users,
  placeholder = "Select user...",
  iconOnly = false,
  trigger,
  disabled = false,
  className,
  id,
  ariaLabel,
  isLoading = false,
  clearable = true,
}: UserSelectPopoverProps) {
  const [open, setOpen] = React.useState(false);

  const currentValueLabel = value?.name ?? placeholder;
  const triggerAriaLabel = ariaLabel
    ? `${ariaLabel}: ${currentValueLabel}`
    : undefined;

  const handleSelect = (user: User) => {
    onSelect(user);
    setOpen(false);
  };

  const handleClear = () => {
    onSelect(null);
    setOpen(false);
  };

  const defaultTrigger = iconOnly ? (
    <Button
      aria-label={triggerAriaLabel}
      variant="ghost"
      size="icon"
      id={id}
      className={cn("h-8 w-8 text-muted-foreground hover:text-foreground", className)}
      disabled={disabled}
    >
      <UserPlusIcon className="h-4 w-4" />
      <span className="sr-only">{placeholder}</span>
    </Button>
  ) : (
    <Button
      aria-label={triggerAriaLabel}
      variant="outline"
      role="combobox"
      aria-expanded={open}
      id={id}
      className={cn("w-[200px] justify-start", className)}
      disabled={disabled}
    >
      {value ? (
        <div className="flex items-center gap-2">
          <PersonAvatar
            avatarUrl={value.avatarUrl}
            className="h-5 w-5"
            fallbackClassName="text-[10px]"
            imageAlt={value.name}
            initials={value.initials || getInitials(value.name)}
            name={value.name}
          />
          <span className="truncate">{value.name}</span>
        </div>
      ) : (
        <span className="text-muted-foreground">{placeholder}</span>
      )}
    </Button>
  );

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{trigger || defaultTrigger}</PopoverTrigger>
      <PopoverContent className="w-[250px] p-0" align="start">
        <Command label="Search users">
          <CommandInput placeholder="Search users..." />
          <CommandList>
            <CommandEmpty>
              {isLoading ? USER_SELECT_LOADING_LABEL : "No users found."}
            </CommandEmpty>
            <CommandGroup>
              {clearable && value && (
                <CommandItem
                  onSelect={handleClear}
                  className="cursor-pointer text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  Clear selection
                </CommandItem>
              )}
              {users.map((user) => (
                <CommandItem
                  key={user.id}
                  value={`${user.name} ${user.email || ""}`}
                  onSelect={() => handleSelect(user)}
                  className="cursor-pointer hover:bg-muted"
                >
                  <PersonAvatar
                    avatarUrl={user.avatarUrl}
                    className="mr-2 h-6 w-6"
                    fallbackClassName="text-[10px]"
                    imageAlt={user.name}
                    initials={user.initials || getInitials(user.name)}
                    name={user.name}
                  />
                  <div className="flex flex-col">
                    <span>{user.name}</span>
                    {user.email && (
                      <span className="text-xs text-muted-foreground">
                        {user.email}
                      </span>
                    )}
                  </div>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

export const USER_SELECT_LOADING_LABEL = "Loading…";

export { UserSelectPopover, getInitials };
export type { UserSelectPopoverProps };
