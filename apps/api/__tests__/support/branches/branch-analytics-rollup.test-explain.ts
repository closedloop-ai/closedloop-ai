const SOURCE_EVENTS_RELATION = "agent_session_token_events";

type ExplainPlanNode = {
  "Relation Name"?: string;
  "Index Name"?: string;
  "Actual Rows"?: number;
  "Actual Loops"?: number;
  "Rows Removed by Filter"?: number;
  Plans?: ExplainPlanNode[];
};

export function sourceRowsTouchedBy(explainRows: unknown): number {
  return sourceRowsUnder(rootPlan(explainRows));
}

export function indexNamesIn(explainRows: unknown): Set<string> {
  const names = new Set<string>();
  const visit = (node: ExplainPlanNode) => {
    if (node["Index Name"]) {
      names.add(node["Index Name"]);
    }
    for (const child of node.Plans ?? []) {
      visit(child);
    }
  };
  visit(rootPlan(explainRows));
  return names;
}

function rootPlan(explainRows: unknown): ExplainPlanNode {
  const [row] = explainRows as { "QUERY PLAN": { Plan: ExplainPlanNode }[] }[];
  return row["QUERY PLAN"][0].Plan;
}

function sourceRowsUnder(node: ExplainPlanNode): number {
  const own =
    node["Relation Name"] === SOURCE_EVENTS_RELATION
      ? ((node["Actual Rows"] ?? 0) + (node["Rows Removed by Filter"] ?? 0)) *
        (node["Actual Loops"] ?? 0)
      : 0;
  return (node.Plans ?? []).reduce(
    (sum, child) => sum + sourceRowsUnder(child),
    own
  );
}
