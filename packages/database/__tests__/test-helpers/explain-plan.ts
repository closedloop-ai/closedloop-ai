export const ROWS_REMOVED_BY_FILTER_LABEL = "Rows Removed by Filter:";

export const INDEX_COND_LABEL = "Index Cond:";

const NON_NEGATIVE_INTEGER_RE = /^\d+$/;

export function requireNonEmptyPlan(plan: string, description: string): string {
  if (plan.trim() === "") {
    throw new Error(
      `${description}: EXPLAIN returned no plan text. The assertions below are upper bounds and would pass vacuously against an empty plan, so this fails closed instead. Check that the query ran and that EXPLAIN output was collected from the first column of every returned row.`
    );
  }
  return plan;
}

export function requireScanNode(plan: string, relation: string): string {
  const lines = plan.split("\n");
  const headers = nodeHeaderIndices(lines);
  const start = requireOneScanNode(lines, headers, relation, plan);
  const end = headers.find((index) => index > start) ?? lines.length;
  return lines.slice(start, end).join("\n");
}

export function requireIndexPredicate(plan: string, relation: string): string {
  const lines = plan.split("\n");
  const headers = nodeHeaderIndices(lines);
  const start = requireOneScanNode(lines, headers, relation, plan);
  const accessPath = withoutAttachedPlans(
    lines.slice(start, accessPathEnd(lines, headers, start))
  );
  const matches = accessPath.filter((line) => line.includes(INDEX_COND_LABEL));
  if (matches.length === 0) {
    throw new Error(
      `The scan of "${relation}" exposes no "${INDEX_COND_LABEL}" anywhere in its access path, so there is no evidence the predicate was pushed into an index and this fails closed.\nAccess path:\n${accessPath.join("\n")}\nPlan:\n${plan}`
    );
  }
  if (matches.length > 1) {
    throw new Error(
      `The access path for "${relation}" exposes ${matches.length} "${INDEX_COND_LABEL}" lines (a BitmapAnd/BitmapOr over several indexes), so which one the assertion describes is ambiguous and this fails closed rather than picking one.\nAccess path:\n${accessPath.join("\n")}`
    );
  }
  return matches[0];
}

export function requirePlanLine(plan: string, label: string): string {
  requireSingleNode(plan, label);
  const line = plan.split("\n").find((candidate) => candidate.includes(label));
  if (line === undefined) {
    throw new Error(
      `Plan node "${label}" is absent, so the assertion on it cannot be evaluated and fails closed rather than defaulting.\nRead the plan below and pick the remedy: (a) the planner regressed to a worse plan — fix the index or the query; or (b) the planner chose a plan that is at least as good and simply had nothing to report, because EXPLAIN's text format omits a zero instrumentation count — in that case re-target the assertion at the node the new plan does expose rather than relaxing it back to a default.\nPlan:\n${plan}`
    );
  }
  return line;
}

export function requireRowsRemovedByFilter(plan: string): number {
  const line = requirePlanLine(plan, ROWS_REMOVED_BY_FILTER_LABEL);
  const raw = line
    .slice(
      line.indexOf(ROWS_REMOVED_BY_FILTER_LABEL) +
        ROWS_REMOVED_BY_FILTER_LABEL.length
    )
    .trim();
  if (!NON_NEGATIVE_INTEGER_RE.test(raw)) {
    throw new Error(
      `"${ROWS_REMOVED_BY_FILTER_LABEL}" carried ${JSON.stringify(raw)}, which is not a bare non-negative integer. The metric is asserted as an upper bound, so an unparseable value fails closed instead of being coerced.\nPlan line:\n${line}`
    );
  }
  return Number.parseInt(raw, 10);
}

const BITMAP_HEAP_SCAN = "Bitmap Heap Scan";

function requireOneScanNode(
  lines: readonly string[],
  headers: readonly number[],
  relation: string,
  plan: string
): number {
  const matched = headers.filter((index) =>
    scansRelation(lines[index], relation)
  );
  if (matched.length === 0) {
    throw new Error(
      `No plan node scans "${relation}", so the assertions on that scan cannot be evaluated and fail closed rather than reading a metric off some other node.\nPlan:\n${plan}`
    );
  }
  if (matched.length > 1) {
    throw new Error(
      `${matched.length} plan nodes scan "${relation}", so which node the assertions describe is ambiguous and this fails closed rather than picking one. Narrow the query, or select the node explicitly.\nPlan:\n${plan}`
    );
  }
  return matched[0];
}

function accessPathEnd(
  lines: readonly string[],
  headers: readonly number[],
  start: number
): number {
  if (!lines[start].includes(BITMAP_HEAP_SCAN)) {
    return headers.find((index) => index > start) ?? lines.length;
  }
  const depth = indentationOf(lines[start]);
  return (
    headers.find(
      (index) => index > start && indentationOf(lines[index]) <= depth
    ) ?? lines.length
  );
}

function indentationOf(line: string): number {
  return line.length - line.trimStart().length;
}

function nodeHeaderIndices(lines: readonly string[]): number[] {
  const indices: number[] = [];
  for (const [index, line] of lines.entries()) {
    if (line.trim() === "") {
      continue;
    }
    if (indices.length === 0 || line.trimStart().startsWith("->")) {
      indices.push(index);
    }
  }
  return indices;
}

function scansRelation(header: string, relation: string): boolean {
  const marker = ` on ${relation}`;
  const at = header.indexOf(marker);
  if (at === -1) {
    return false;
  }
  const next = header.charAt(at + marker.length);
  return next === "" || next === " ";
}

function withoutAttachedPlans(lines: readonly string[]): string[] {
  const kept: string[] = [];
  let attachedDepth: number | null = null;
  for (const line of lines) {
    const depth = indentationOf(line);
    if (attachedDepth !== null && depth > attachedDepth) {
      continue;
    }
    attachedDepth = null;
    if (ATTACHED_PLAN_RE.test(line.trimStart())) {
      attachedDepth = depth;
      continue;
    }
    kept.push(line);
  }
  return kept;
}

const ATTACHED_PLAN_RE = /^(?:SubPlan|InitPlan)\b/;

function requireSingleNode(plan: string, label: string): void {
  const headers = nodeHeaderIndices(plan.split("\n"));
  if (headers.length > 1) {
    throw new Error(
      `"${label}" was read from text spanning ${headers.length} plan nodes, so the value returned would be whichever node sorts first rather than the node under test. Scope the read with \`requireScanNode\` first.\nPlan:\n${plan}`
    );
  }
}
