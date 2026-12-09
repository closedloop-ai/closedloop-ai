"use client";

import * as React from "react";
import { CalendarIcon, XIcon } from "lucide-react";
import { format } from "date-fns/format";
import { cn } from "@closedloop-ai/design-system/lib/utils";
import { Button } from "@closedloop-ai/design-system/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@closedloop-ai/design-system/components/ui/popover";
import { Calendar } from "@closedloop-ai/design-system/components/ui/calendar";

interface DatePickerPopoverProps {
  value?: Date | null;
  onSelect: (date: Date | null) => void;
  placeholder?: string;
  iconOnly?: boolean;
  trigger?: React.ReactNode;
  disabled?: boolean;
  className?: string;
  dateFormat?: string;
  fromDate?: Date;
  toDate?: Date;
}

function DatePickerPopover({
  value,
  onSelect,
  placeholder = "Select date...",
  iconOnly = false,
  trigger,
  disabled = false,
  className,
  dateFormat = "MMM d, yyyy",
  fromDate,
  toDate,
}: DatePickerPopoverProps) {
  const [open, setOpen] = React.useState(false);

  const handleSelect = (date: Date | undefined) => {
    onSelect(date || null);
    setOpen(false);
  };

  const handleClear = (e: React.MouseEvent) => {
    e.stopPropagation();
    onSelect(null);
  };

  const handleClearKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      e.stopPropagation();
      onSelect(null);
    }
  };

  const defaultTrigger = iconOnly ? (
    <Button
      variant="ghost"
      size="icon"
      className={cn("h-8 w-8 text-muted-foreground hover:text-foreground", className)}
      disabled={disabled}
    >
      <CalendarIcon className="h-4 w-4" />
      <span className="sr-only">{placeholder}</span>
    </Button>
  ) : (
    <Button
      variant="outline"
      role="combobox"
      aria-expanded={open}
      className={cn(
        "w-[200px] justify-start text-left font-normal",
        !value && "text-muted-foreground",
        className
      )}
      disabled={disabled}
    >
      <CalendarIcon className="mr-2 h-4 w-4" />
      {value ? (
        <div className="flex items-center justify-between flex-1">
          <span>{format(value, dateFormat)}</span>
          <XIcon
            aria-label={DATE_PICKER_CLEAR_LABEL}
            className="h-4 w-4 cursor-pointer opacity-50 pointer-events-auto hover:opacity-100"
            onClick={handleClear}
            onKeyDown={handleClearKeyDown}
            role="button"
            tabIndex={0}
          />
        </div>
      ) : (
        <span>{placeholder}</span>
      )}
    </Button>
  );

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{trigger || defaultTrigger}</PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start">
        <Calendar
          mode="single"
          defaultMonth={value || undefined}
          selected={value || undefined}
          onSelect={handleSelect}
          initialFocus
          disabled={
            fromDate && toDate
              ? { before: fromDate, after: toDate }
              : fromDate
                ? { before: fromDate }
                : toDate
                  ? { after: toDate }
                  : undefined
          }
        />
        {value && (
          <div className="border-t p-2">
            <Button
              variant="ghost"
              size="sm"
              className="w-full text-muted-foreground"
              onClick={() => {
                onSelect(null);
                setOpen(false);
              }}
            >
              {DATE_PICKER_CLEAR_LABEL}
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

export { DatePickerPopover };
export type { DatePickerPopoverProps };

export const DATE_PICKER_CLEAR_LABEL = "Clear date";
