"use client";

import { Input } from "@repo/design-system/components/ui/input";
import { useEffect, useRef, useState } from "react";
import {
  LIST_TOOLBAR_SEARCH_LABEL,
  LIST_TOOLBAR_SEARCH_PLACEHOLDER,
} from "./list-toolbar-copy";

export type ListToolbarSearchControl = {
  onChange: (value: string) => void;
  value: string;
};

export function ListToolbarSearch({
  onChange,
  value,
}: ListToolbarSearchControl) {
  const [draft, setDraft] = useState(value);
  const focused = useRef(false);
  useEffect(() => {
    if (focused.current) {
      return;
    }
    setDraft((current) => (current.trim() === value.trim() ? current : value));
  }, [value]);
  return (
    <Input
      aria-label={LIST_TOOLBAR_SEARCH_LABEL}
      className="h-8 max-w-64"
      onBlur={() => {
        focused.current = false;
        setDraft((current) =>
          current.trim() === value.trim() ? current : value
        );
      }}
      onChange={(event) => {
        setDraft(event.target.value);
        onChange(event.target.value);
      }}
      onFocus={() => {
        focused.current = true;
      }}
      placeholder={LIST_TOOLBAR_SEARCH_PLACEHOLDER}
      value={draft}
    />
  );
}
