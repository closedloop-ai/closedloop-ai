"use client";

import { Button } from "@repo/design-system/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@repo/design-system/components/ui/dropdown-menu";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@repo/design-system/components/ui/toggle-group";
import { useContainerWidth } from "@repo/design-system/hooks/use-container-width";
import { cn } from "@repo/design-system/lib/utils";
import { ChevronDownIcon, type LucideIcon } from "lucide-react";
import { ScrollFadeTrack } from "../../../shared/components/scroll-fade-track";
import { fitTypeTabs } from "../../lib/agents-type-tab-fit";

export type AgentsTypeTabOption = {
  value: string;
  label: string;
  icon: LucideIcon;
};

export type AgentsTypeTabStripProps = Readonly<{
  options: readonly AgentsTypeTabOption[];
  value: string;
  onValueChange: (value: string) => void;
  overflowMenuEnabled?: boolean;
  framed?: boolean;
}>;

export function AgentsTypeTabStrip({
  options,
  value,
  onValueChange,
  overflowMenuEnabled = false,
  framed = true,
}: AgentsTypeTabStripProps) {
  const { ref, width, measured } = useContainerWidth<HTMLDivElement>();
  const { visible, overflow } = fitTypeTabs(
    options,
    overflowMenuEnabled && measured ? width : Number.NaN,
    (option) => option.value === value,
    (option) => option.label
  );

  return (
    <div
      className={cn(
        "flex shrink-0 items-center gap-2",
        framed && "border-b px-4 pt-3"
      )}
      ref={ref}
    >
      <ScrollFadeTrack>
        <ToggleGroup
          aria-label="Component type"
          onValueChange={onValueChange}
          type="single"
          value={value}
          variant="outline"
        >
          {visible.map((option) => (
            <ToggleGroupItem
              aria-label={option.label}
              key={option.value}
              value={option.value}
            >
              <option.icon className="size-4" />
              {option.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </ScrollFadeTrack>
      {overflow.length > 0 ? (
        <AgentsTypeTabOverflowMenu
          onValueChange={onValueChange}
          options={overflow}
        />
      ) : null}
    </div>
  );
}

function AgentsTypeTabOverflowMenu({
  options,
  onValueChange,
}: Readonly<{
  options: readonly AgentsTypeTabOption[];
  onValueChange: (value: string) => void;
}>) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          aria-label={overflowAriaLabel(options.map((option) => option.label))}
          className="h-7 shrink-0 text-xs"
          size="sm"
          variant="ghost"
        >
          {`+${options.length}`}
          <ChevronDownIcon className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {options.map((option) => (
          <DropdownMenuItem
            key={option.value}
            onSelect={() => onValueChange(option.value)}
          >
            <option.icon className="size-4" />
            {option.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function overflowAriaLabel(labels: readonly string[]): string {
  return `${labels.length} more component types: ${labels.join(", ")}`;
}
