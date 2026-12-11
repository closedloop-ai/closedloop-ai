import { Fragment, type ReactNode } from "react";

export function LabelledStates({
  rows,
}: Readonly<{ rows: ReadonlyArray<readonly [string, ReactNode]> }>) {
  return (
    <div className="grid grid-cols-[9rem_auto] items-center gap-x-6 gap-y-2 text-muted-foreground text-sm">
      {rows.map(([label, state]) => (
        <Fragment key={label}>
          <span>{label}</span>
          <div className="flex border-y">{state}</div>
        </Fragment>
      ))}
    </div>
  );
}
