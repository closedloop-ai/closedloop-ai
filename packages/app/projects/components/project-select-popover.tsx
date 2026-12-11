"use client";

import {
  compareListQueryText,
  ListQueryTextOrdering,
} from "@repo/api/src/types/list-query-ordering-semantics";
import {
  Button,
  type ButtonProps,
} from "@repo/design-system/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@repo/design-system/components/ui/command";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@repo/design-system/components/ui/popover";
import { cn } from "@repo/design-system/lib/utils";
import { FolderIcon } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";

export type ProjectOption = {
  id: string;
  name: string;
  slug?: string | null;
};

export type ProjectSelectPopoverProps = {
  value?: ProjectOption | null;
  onSelect: (project: ProjectOption | null) => void;
  allowClear?: boolean;
  onOpenChange?: (open: boolean) => void;
  variant?: ButtonProps["variant"];
  projects: readonly ProjectOption[];
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  id?: string;
  ariaLabel?: string;
  isLoading?: boolean;
  isError?: boolean;
  emptyMark?: ReactNode;
  leadingIcon?: boolean;
};

export function ProjectSelectPopover({
  value,
  onSelect,
  projects,
  placeholder = "Select project…",
  disabled = false,
  className,
  id,
  ariaLabel,
  isLoading = false,
  isError = false,
  emptyMark,
  leadingIcon = true,
  allowClear = true,
  variant = "outline",
  onOpenChange,
}: ProjectSelectPopoverProps) {
  const [open, setOpen] = useState(false);
  const sortedProjects = useMemo(
    () => [...projects].sort(compareProjectsByName),
    [projects]
  );

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    onOpenChange?.(next);
  };

  const currentValueLabel = value?.name ?? placeholder;
  const triggerAriaLabel = ariaLabel
    ? `${ariaLabel}: ${currentValueLabel}`
    : undefined;

  const handleSelect = (project: ProjectOption) => {
    onSelect(project);
    handleOpenChange(false);
  };

  const handleClear = () => {
    onSelect(null);
    handleOpenChange(false);
  };

  return (
    <Popover onOpenChange={handleOpenChange} open={open}>
      <PopoverTrigger asChild>
        <Button
          aria-expanded={open}
          aria-label={triggerAriaLabel}
          className={cn("w-full justify-start", className)}
          disabled={disabled}
          id={id}
          role="combobox"
          variant={variant}
        >
          {leadingIcon ? <FolderIcon aria-hidden className="shrink-0" /> : null}
          {value ? (
            <span className="min-w-0 truncate">{value.name}</span>
          ) : (
            (emptyMark ?? (
              <span className="text-muted-foreground">{placeholder}</span>
            ))
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-auto max-w-xs p-0"
        collisionPadding={8}
        data-no-row-select
      >
        <Command label="Search projects">
          <CommandInput placeholder="Search projects…" />
          <CommandList>
            <CommandEmpty>{emptyStateMessage(isLoading, isError)}</CommandEmpty>
            <CommandGroup>
              {value && allowClear ? (
                <CommandItem
                  className="cursor-pointer text-muted-foreground hover:bg-muted hover:text-foreground"
                  onSelect={handleClear}
                >
                  Clear selection
                </CommandItem>
              ) : null}
              {sortedProjects.map((project) => (
                <CommandItem
                  className="cursor-pointer hover:bg-muted"
                  key={project.id}
                  onSelect={() => handleSelect(project)}
                  value={`${project.name} ${project.slug ?? ""}`}
                >
                  <div className="flex flex-col">
                    <span>{project.name}</span>
                    {project.slug ? (
                      <span className="text-muted-foreground text-xs">
                        {project.slug}
                      </span>
                    ) : null}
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

export function projectSelectionValue(project: ProjectOption): string {
  return project.slug && project.slug.length > 0 ? project.slug : project.id;
}

function emptyStateMessage(isLoading: boolean, isError: boolean): string {
  if (isLoading) {
    return "Loading projects…";
  }
  if (isError) {
    return "Couldn't load projects. Check your connection and try again.";
  }
  return "No projects found.";
}

function compareProjectsByName(a: ProjectOption, b: ProjectOption): number {
  return (
    compareListQueryText(a.name, b.name, ListQueryTextOrdering.Collated) ||
    compareListQueryText(a.id, b.id, ListQueryTextOrdering.CodeUnit)
  );
}
