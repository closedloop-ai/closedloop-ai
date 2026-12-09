"use client";

import { ArrowUpRightIcon, EyeOffIcon } from "lucide-react";
import { type DataLine, dataLineEgressLabel } from "../lib/data-sync-copy";

type DataLineRowProps = DataLine & {
  as?: "div" | "span";
};

export function DataLineRow({ label, kind, as = "div" }: DataLineRowProps) {
  const Wrapper = as;
  const isSync = kind === "sync";
  return (
    <Wrapper className="flex items-center gap-2 text-xs">
      {isSync ? (
        <ArrowUpRightIcon
          aria-hidden="true"
          className="size-3.5 shrink-0 text-foreground"
        />
      ) : (
        <EyeOffIcon
          aria-hidden="true"
          className="size-3.5 shrink-0 text-muted-foreground"
        />
      )}
      <span className={isSync ? "text-foreground" : "text-muted-foreground"}>
        {label}
        <span className="sr-only"> — {dataLineEgressLabel(kind)}</span>
      </span>
    </Wrapper>
  );
}
