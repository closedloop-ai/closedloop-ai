"use client";

import type { BranchSession } from "@repo/api/src/types/branch";
import { distinctTimelineSessions } from "@repo/app/shared/lib/sessions-timeline/timeline-session-cost";
import { cn } from "@repo/design-system/lib/utils";
import { Link } from "@repo/navigation/link";
import { ChevronRightIcon } from "lucide-react";
import { useId, useState } from "react";

export const TRACE_SESSION_LINKS_LABEL = "Sessions in this trace";

export function traceSessionLabel(
  session: Pick<BranchSession, "name" | "sessionId" | "slug">
): string {
  return session.name ?? session.slug ?? session.sessionId;
}

export function TraceSessionLinks({
  getSessionHref,
  hidden,
  id,
  sessions,
}: {
  getSessionHref: (sessionId: string) => string;
  hidden?: boolean;
  id?: string;
  sessions: readonly BranchSession[];
}) {
  const distinct = distinctTimelineSessions(sessions);
  if (distinct.length === 0) {
    return null;
  }
  return (
    <nav
      aria-label={TRACE_SESSION_LINKS_LABEL}
      className="bq-act-legend"
      hidden={hidden}
      id={id}
    >
      {distinct.map((session) => {
        const label = traceSessionLabel(session);
        return (
          <Link
            className="bq-lg bq-lg-name max-w-64 hover:underline focus-visible:underline"
            href={getSessionHref(session.sessionId)}
            key={session.sessionId}
            title={label}
          >
            <span className="min-w-0 truncate">{label}</span>
          </Link>
        );
      })}
    </nav>
  );
}

export type TraceSessionLinksDisclosure = {
  available: boolean;
  hasToggle: boolean;
  id: string;
  open: boolean;
  toggle: () => void;
  visible: boolean;
};

export function useTraceSessionLinksDisclosure({
  branchId,
  hasLinks,
  sessionCount,
  showSessionCount,
}: {
  branchId: string;
  hasLinks: boolean;
  sessionCount: number;
  showSessionCount: boolean;
}): TraceSessionLinksDisclosure {
  const id = useId();
  const [openFor, setOpenFor] = useState<string | null>(null);
  const open = openFor === branchId;
  const available = hasLinks && sessionCount > 0;
  return {
    available,
    hasToggle: available && showSessionCount,
    id,
    open,
    toggle: () => setOpenFor(open ? null : branchId),
    visible: available && (open || !showSessionCount),
  };
}

export function TraceSessionCount({
  disclosure,
  label,
}: {
  disclosure: TraceSessionLinksDisclosure;
  label: string;
}) {
  if (!disclosure.hasToggle) {
    return label;
  }
  return (
    <button
      aria-controls={disclosure.id}
      aria-expanded={disclosure.open}
      className="inline-flex cursor-pointer items-center gap-0.5 border-0 bg-transparent p-0 font-[inherit] text-[inherit] hover:underline focus-visible:underline"
      onClick={disclosure.toggle}
      type="button"
    >
      {label}
      <ChevronRightIcon
        aria-hidden
        className={cn(
          "size-3 transition-transform",
          disclosure.open && "rotate-90"
        )}
      />
    </button>
  );
}
