"use client";

import { formatDateTimeOrFallback } from "@repo/app/shared/lib/date-utils";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@repo/design-system/components/ui/alert";
import { Badge } from "@repo/design-system/components/ui/badge";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@repo/design-system/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@repo/design-system/components/ui/table";
import type {
  DiagnosticsWithheldRow,
  DiagnosticsWithheldScan,
} from "../lib/diagnostics-payload";

type WithheldSectionProps = {
  withheld: DiagnosticsWithheldRow[] | undefined;
  scans: DiagnosticsWithheldScan[] | undefined;
};

const TITLE_ID = "withheld-subagents-title";

export const UNAVAILABLE = "Unavailable";

const UNKNOWN = "Unknown";

function addTotal(current: number | null, delta: number | null): number | null {
  if (current === null || delta === null) {
    return null;
  }
  const next = current + delta;
  return Number.isSafeInteger(next) ? next : null;
}

function totals(withheld: readonly DiagnosticsWithheldRow[]): {
  sessions: number;
  tokens: number | null;
  cacheTokens: number | null;
} {
  let sessions = 0;
  let tokens: number | null = 0;
  let cacheTokens: number | null = 0;
  for (const row of withheld) {
    sessions += row.withheldCount;
    tokens = addTotal(tokens, row.withheldTokens);
    cacheTokens = addTotal(cacheTokens, row.withheldCacheTokens);
  }
  return { sessions, tokens, cacheTokens };
}

function formatTokens(value: number | null): string {
  if (value === null) {
    return UNAVAILABLE;
  }
  return value.toLocaleString();
}

function formatWindow(row: DiagnosticsWithheldRow): string {
  if (row.earliestChildStartedAt === null && row.latestChildEndedAt === null) {
    return UNKNOWN;
  }
  const from = formatDateTimeOrFallback(row.earliestChildStartedAt, {
    fallback: UNKNOWN,
  });
  const to = formatDateTimeOrFallback(row.latestChildEndedAt, {
    fallback: UNKNOWN,
  });
  return `${from} to ${to}`;
}

function headline(sessions: number, tokens: number | null): string {
  const plural = sessions === 1 ? "" : "s";
  if (tokens === null) {
    return `${sessions} subagent session${plural} withheld, token total unavailable`;
  }
  return `${sessions} subagent session${plural} withheld, ${tokens.toLocaleString()} tokens missing`;
}

function cacheNote(cacheTokens: number | null): string {
  if (cacheTokens === null) {
    return "The cache token total for these sessions is unavailable.";
  }
  return `A further ${cacheTokens.toLocaleString()} cache tokens are missing from cache figures, which session totals do not count.`;
}

function coverageNote(
  withheld: readonly DiagnosticsWithheldRow[],
  scans: readonly DiagnosticsWithheldScan[]
): string {
  const scannedAt = new Map(
    scans.map((scan) => [scan.sourcePath, scan.observedAt])
  );
  const stores = new Set(withheld.map((row) => row.sourcePath));
  const instants: string[] = [];
  let unscanned = 0;
  for (const store of stores) {
    const observedAt = scannedAt.get(store);
    if (observedAt === undefined) {
      unscanned += 1;
    } else {
      instants.push(observedAt);
    }
  }
  const plural = stores.size === 1 ? "" : "s";
  const oldest =
    instants.length > 0
      ? instants.reduce((a, b) => (b < a ? b : a))
      : undefined;
  const coverage =
    oldest === undefined
      ? `Totals cover ${stores.size} store${plural}.`
      : `Totals cover ${stores.size} store${plural}, the least recently scanned on ${formatDateTimeOrFallback(oldest, { fallback: UNKNOWN })}.`;
  if (unscanned === 0) {
    return coverage;
  }
  const staleplural = unscanned === 1 ? " has" : "s have";
  return `${coverage} ${unscanned} of them${staleplural} not reported a scan, so that part of the total may be out of date.`;
}

function WithheldBody({
  withheld,
  scans,
}: {
  withheld: DiagnosticsWithheldRow[];
  scans: DiagnosticsWithheldScan[];
}) {
  const { sessions, tokens, cacheTokens } = totals(withheld);
  return (
    <div className="space-y-4">
      <Alert variant="warning">
        <AlertTitle>{headline(sessions, tokens)}</AlertTitle>
        <AlertDescription>
          Their parent session failed to parse, so they could not be imported.
          Session and period totals are short by that much, not zero.{" "}
          {cacheNote(cacheTokens)} {coverageNote(withheld, scans)}
        </AlertDescription>
      </Alert>
      <Table>
        <caption className="sr-only">
          OpenCode subagent sessions withheld from import, by parent session
        </caption>
        <TableHeader>
          <TableRow>
            <TableHead>Parent session</TableHead>
            <TableHead>Store</TableHead>
            <TableHead className="text-right">Sessions</TableHead>
            <TableHead className="text-right">Tokens</TableHead>
            <TableHead className="text-right">Cache</TableHead>
            <TableHead>Period affected</TableHead>
            <TableHead>Reason</TableHead>
            <TableHead>Last seen</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {withheld.map((row) => (
            <TableRow key={`${row.sourcePath}\u0000${row.rootRawId}`}>
              <TableCell
                className="max-w-[200px] truncate font-mono text-xs"
                title={row.rootRawId}
              >
                {row.rootRawId}
              </TableCell>
              <TableCell
                className="max-w-[200px] truncate font-mono text-xs"
                title={row.sourcePath}
              >
                {row.sourcePath}
              </TableCell>
              <TableCell className="text-right font-medium tabular-nums">
                {row.withheldCount}
              </TableCell>
              <TableCell className="text-right font-medium tabular-nums">
                {formatTokens(row.withheldTokens)}
              </TableCell>
              <TableCell className="text-right font-medium tabular-nums">
                {formatTokens(row.withheldCacheTokens)}
              </TableCell>
              <TableCell className="max-w-[220px] text-xs">
                <span className="block truncate">{formatWindow(row)}</span>
                {row.windowPartial && (
                  <span className="block text-[var(--muted-foreground)]">
                    Possibly wider
                  </span>
                )}
              </TableCell>
              <TableCell
                className="max-w-[250px] truncate text-[var(--muted-foreground)] text-xs"
                title={row.reason}
              >
                {row.reason}
              </TableCell>
              <TableCell className="whitespace-nowrap text-[var(--muted-foreground)] text-xs">
                {formatDateTimeOrFallback(row.observedAt, {
                  fallback: UNKNOWN,
                })}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function WithheldNone({ scans }: { scans: DiagnosticsWithheldScan[] }) {
  const plural = scans.length === 1 ? "" : "s";
  return (
    <div className="space-y-2 py-8 text-center">
      <p className="text-[var(--muted-foreground)] text-sm">
        No subagent sessions are currently withheld across {scans.length}{" "}
        scanned store{plural}.
      </p>
      <p className="text-[var(--muted-foreground)] text-xs">
        This covers subagents withheld because their parent failed to parse. It
        does not cover a parent that failed to parse with no subagents under it.
      </p>
    </div>
  );
}

function WithheldNotScanned() {
  return (
    <Alert variant="warning">
      <AlertTitle>No OpenCode store has reported yet</AlertTitle>
      <AlertDescription>
        Nothing has completed a scan, so whether any sessions are withheld is
        unknown. That is not the same as none being withheld.
      </AlertDescription>
    </Alert>
  );
}

function WithheldUnavailable() {
  return (
    <Alert variant="warning">
      <AlertTitle>Withheld data unavailable</AlertTitle>
      <AlertDescription>
        This build cannot report withheld sessions, so whether any are missing
        is unknown. That is not the same as none being withheld.
      </AlertDescription>
    </Alert>
  );
}

function renderBody(
  withheld: DiagnosticsWithheldRow[] | undefined,
  scans: DiagnosticsWithheldScan[] | undefined
): React.ReactNode {
  if (withheld === undefined || scans === undefined) {
    return <WithheldUnavailable />;
  }
  if (withheld.length === 0) {
    if (scans.length === 0) {
      return <WithheldNotScanned />;
    }
    return <WithheldNone scans={scans} />;
  }
  return <WithheldBody scans={scans} withheld={withheld} />;
}

export function WithheldSection({ withheld, scans }: WithheldSectionProps) {
  const count = withheld?.length ?? 0;
  return (
    <Card aria-labelledby={TITLE_ID} role="region">
      <CardHeader>
        <CardTitle id={TITLE_ID}>
          Withheld OpenCode Subagents
          {count > 0 && (
            <Badge className="ml-2" variant="secondary">
              {count}
            </Badge>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent>{renderBody(withheld, scans)}</CardContent>
    </Card>
  );
}
