"use client";

import { CHIP_FOCUS_RING_CLASS } from "@repo/design-system/components/ui/chip";
import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import { ArrowUpRightIcon, SearchIcon } from "lucide-react";

export type SearchExampleQuery = { query: string; caption: string };

export const SEARCH_EXAMPLE_QUERIES: readonly SearchExampleQuery[] = [
  {
    query: "agent type:agent_session status:DONE",
    caption: "Finished agent sessions",
  },
  {
    query: "type:branch type:document",
    caption: "Branches and docs, one query",
  },
  { query: "priority>=HIGH status:BLOCKED", caption: "Urgent and stuck" },
];

export function SearchEmptyOnRamp({
  onRunExample,
}: Readonly<{ onRunExample: (query: string) => void }>) {
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col items-center gap-6">
      <EmptyState
        description="Type words to search, or compose a filter query — combine type:, status:, priority, project:, and an @owner mention to narrow the results."
        icon={SearchIcon}
        title="Search everything"
      />
      <ul className="flex w-full flex-col gap-2 text-left">
        {SEARCH_EXAMPLE_QUERIES.map((example) => (
          <ExampleRow
            example={example}
            key={example.query}
            onRun={onRunExample}
          />
        ))}
      </ul>
    </div>
  );
}

function ExampleRow({
  example,
  onRun,
}: Readonly<{
  example: SearchExampleQuery;
  onRun: (query: string) => void;
}>) {
  return (
    <li>
      <button
        className={`group flex w-full items-center justify-between gap-3 rounded-md border border-border px-3 py-2.5 text-left hover:border-primary/40 hover:bg-muted ${CHIP_FOCUS_RING_CLASS}`}
        onClick={() => onRun(example.query)}
        type="button"
      >
        <span className="flex min-w-0 flex-col">
          <span className="truncate font-medium text-foreground text-sm">
            {example.query}
          </span>
          <span className="truncate text-muted-foreground text-xs">
            {example.caption}
          </span>
        </span>
        <ArrowUpRightIcon
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground group-hover:text-foreground"
        />
      </button>
    </li>
  );
}
