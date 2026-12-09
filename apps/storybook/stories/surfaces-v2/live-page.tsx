import type { ReactNode } from "react";
import {
  type NavCounts,
  type NavItemReplacements,
  V2AppFrame,
} from "../composites-v2/v2-global-nav";

export function LivePage({
  activePath,
  children,
  counts,
  replacements,
}: {
  activePath: string;
  children: ReactNode;
  counts?: NavCounts;
  replacements?: NavItemReplacements;
}) {
  return (
    <V2AppFrame
      activePath={activePath}
      counts={counts}
      replacements={replacements}
    >
      <div className="flex h-full max-h-full flex-col overflow-hidden">
        {children}
      </div>
    </V2AppFrame>
  );
}
