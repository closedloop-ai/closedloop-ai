import { describe, expect, it } from "vitest";
import {
  INDEX_COND_LABEL,
  ROWS_REMOVED_BY_FILTER_LABEL,
  requireIndexPredicate,
  requireNonEmptyPlan,
  requirePlanLine,
  requireRowsRemovedByFilter,
  requireScanNode,
} from "./test-helpers/explain-plan";

const HEALTHY_PLAN = [
  "Index Scan using agent_components_org_pack_id_idx on agent_components",
  "  Index Cond: ((organization_id = $1) AND (pack_id = ANY ($2)))",
  "  Filter: ((component_kind = ANY ($3)) AND (component_key IS NOT NULL))",
  "  Rows Removed by Filter: 32",
].join("\n");

const REGRESSED_PLAN = [
  "Index Scan using agent_components_organization_id_idx on agent_components",
  "  Index Cond: (organization_id = $1)",
  "  Filter: (pack_id = ANY ($2))",
  "  Rows Removed by Filter: 2388",
].join("\n");

const PLAN_WITHOUT_METRIC = [
  "Seq Scan on agent_components",
  "  Filter: ((organization_id = $1) AND (pack_id = ANY ($2)))",
].join("\n");

const NO_PLAN_TEXT_RE = /EXPLAIN returned no plan text/;
const CASE_NAME_RE = /zero-match join/;
const INDEX_COND_ABSENT_RE = /Plan node "Index Cond:" is absent/;
const ROWS_REMOVED_ABSENT_RE = /Plan node "Rows Removed by Filter:" is absent/;
const SEQ_SCAN_RE = /Seq Scan on agent_components/;
const NOT_BARE_INTEGER_RE = /is not a bare non-negative integer/;
const SPANNING_NODES_RE = /spanning 3 plan nodes/;
const NO_SCAN_NODE_RE = /No plan node scans/;
const AMBIGUOUS_SCAN_NODE_RE = /plan nodes scan "agent_components"/;
const NO_INDEX_COND_RE = /exposes no "Index Cond:" anywhere in its access path/;
const AMBIGUOUS_INDEX_COND_RE = /exposes 2 "Index Cond:" lines/;

const BITMAP_PLAN = [
  "Bitmap Heap Scan on agent_components (actual rows=0 loops=1)",
  "  Recheck Cond: ((organization_id = '14d8c474'::uuid) AND (pack_id = ANY ('{pack-1,pack-2}'::text[])))",
  "  Filter: ((component_key IS NOT NULL) AND (component_kind = ANY ('{skill,command,subagent,mcp}'::text[])))",
  `  ${ROWS_REMOVED_BY_FILTER_LABEL} 32`,
  "  Heap Blocks: exact=2",
  "  ->  Bitmap Index Scan on agent_components_org_pack_id_idx (actual rows=32 loops=1)",
  `        ${INDEX_COND_LABEL} ((organization_id = '14d8c474'::uuid) AND (pack_id = ANY ('{pack-1,pack-2}'::text[])))`,
].join("\n");

const MULTI_NODE_PLAN = [
  "Nested Loop",
  "  -> Index Scan using packs_pkey on packs",
  `        ${ROWS_REMOVED_BY_FILTER_LABEL} 7`,
  "  -> Index Scan using agent_components_org_pack_id_idx on agent_components",
  "        Index Cond: ((organization_id = $1) AND (pack_id = ANY ($2)))",
  `        ${ROWS_REMOVED_BY_FILTER_LABEL} 9000`,
].join("\n");

describe("requireNonEmptyPlan", () => {
  it("returns the plan text when EXPLAIN produced output", () => {
    expect(requireNonEmptyPlan(HEALTHY_PLAN, "case")).toBe(HEALTHY_PLAN);
  });

  it("throws on an empty plan instead of letting every assertion read vacuously", () => {
    expect(() => requireNonEmptyPlan("", "zero-match join")).toThrow(
      NO_PLAN_TEXT_RE
    );
  });

  it("throws on a whitespace-only plan", () => {
    expect(() => requireNonEmptyPlan("  \n \n", "zero-match join")).toThrow(
      NO_PLAN_TEXT_RE
    );
  });

  it("names the failing case so the error identifies which EXPLAIN was unavailable", () => {
    expect(() => requireNonEmptyPlan("", "zero-match join")).toThrow(
      CASE_NAME_RE
    );
  });
});

describe("requirePlanLine", () => {
  it("returns the first line carrying the label", () => {
    expect(requirePlanLine(HEALTHY_PLAN, INDEX_COND_LABEL)).toContain(
      "pack_id"
    );
  });

  it("throws when the expected plan node is absent instead of returning an empty string", () => {
    expect(() =>
      requirePlanLine(PLAN_WITHOUT_METRIC, INDEX_COND_LABEL)
    ).toThrow(INDEX_COND_ABSENT_RE);
  });

  it("embeds the plan in the failure so the chosen plan is readable from the error", () => {
    expect(() =>
      requirePlanLine(PLAN_WITHOUT_METRIC, INDEX_COND_LABEL)
    ).toThrow(SEQ_SCAN_RE);
  });

  it("refuses to read a node-scoped label off a multi-node plan", () => {
    expect(() =>
      requirePlanLine(MULTI_NODE_PLAN, ROWS_REMOVED_BY_FILTER_LABEL)
    ).toThrow(SPANNING_NODES_RE);
  });
});

describe("requireScanNode", () => {
  it("selects the target scan even when an unrelated node comes first", () => {
    const scan = requireScanNode(MULTI_NODE_PLAN, "agent_components");
    expect(scan).toContain("agent_components_org_pack_id_idx");
    expect(requireRowsRemovedByFilter(scan)).toBe(9000);
  });

  it("stops at the node's first child so a child's metric is not read as the node's", () => {
    const parentWithChild = [
      "Nested Loop",
      "  -> Index Scan using agent_components_org_pack_id_idx on agent_components",
      "        Index Cond: (organization_id = $1)",
      "    -> Seq Scan on packs",
      `          ${ROWS_REMOVED_BY_FILTER_LABEL} 9000`,
    ].join("\n");
    const scan = requireScanNode(parentWithChild, "agent_components");
    expect(scan).not.toContain("9000");
    expect(() => requireRowsRemovedByFilter(scan)).toThrow(
      ROWS_REMOVED_ABSENT_RE
    );
  });

  it("throws when no node scans the relation instead of falling back to the plan", () => {
    expect(() => requireScanNode(MULTI_NODE_PLAN, "sessions")).toThrow(
      NO_SCAN_NODE_RE
    );
  });

  it("selects each relation of a join independently", () => {
    expect(
      requireRowsRemovedByFilter(requireScanNode(MULTI_NODE_PLAN, "packs"))
    ).toBe(7);
    expect(
      requireRowsRemovedByFilter(
        requireScanNode(MULTI_NODE_PLAN, "agent_components")
      )
    ).toBe(9000);
  });

  it("throws when more than one node scans the relation rather than picking one", () => {
    const ambiguous = [
      "Nested Loop",
      "  -> Seq Scan on agent_components",
      `        ${ROWS_REMOVED_BY_FILTER_LABEL} 7`,
      "  -> Index Scan using agent_components_org_pack_id_idx on agent_components",
      `        ${ROWS_REMOVED_BY_FILTER_LABEL} 9000`,
    ].join("\n");
    expect(() => requireScanNode(ambiguous, "agent_components")).toThrow(
      AMBIGUOUS_SCAN_NODE_RE
    );
  });

  it("does not match a relation whose name merely prefixes the scanned one", () => {
    const archive = [
      "Nested Loop",
      "  -> Seq Scan on agent_components_archive",
      `        ${ROWS_REMOVED_BY_FILTER_LABEL} 9000`,
    ].join("\n");
    expect(() => requireScanNode(archive, "agent_components")).toThrow(
      NO_SCAN_NODE_RE
    );
  });

  it("excludes the bitmap-index child from the node's own metric block", () => {
    const scan = requireScanNode(BITMAP_PLAN, "agent_components");
    expect(requireRowsRemovedByFilter(scan)).toBe(32);
    expect(scan).not.toContain(INDEX_COND_LABEL);
  });

  it("selects the root node when the plan is a single scan", () => {
    expect(requireScanNode(HEALTHY_PLAN, "agent_components")).toBe(
      HEALTHY_PLAN
    );
    expect(
      requireRowsRemovedByFilter(
        requireScanNode(HEALTHY_PLAN, "agent_components")
      )
    ).toBe(32);
  });
});

describe("requireRowsRemovedByFilter", () => {
  it("reads the metric from a healthy plan", () => {
    expect(requireRowsRemovedByFilter(HEALTHY_PLAN)).toBe(32);
  });

  it("reads the regressed plan's metric, which exceeds the guard's bound", () => {
    expect(requireRowsRemovedByFilter(REGRESSED_PLAN)).toBe(2388);
  });

  it("throws when the plan reports no Rows Removed by Filter rather than defaulting to 0", () => {
    expect(() => requireRowsRemovedByFilter(PLAN_WITHOUT_METRIC)).toThrow(
      ROWS_REMOVED_ABSENT_RE
    );
  });

  it("throws on an empty plan rather than defaulting to 0", () => {
    expect(() => requireRowsRemovedByFilter("")).toThrow(
      ROWS_REMOVED_ABSENT_RE
    );
  });

  it("throws on a truncated metric value instead of coercing it", () => {
    const truncated = `Seq Scan on agent_components\n  ${ROWS_REMOVED_BY_FILTER_LABEL}`;
    expect(() => requireRowsRemovedByFilter(truncated)).toThrow(
      NOT_BARE_INTEGER_RE
    );
  });

  it("throws on trailing garbage that Number.parseInt would silently accept", () => {
    const garbled = `Seq Scan on agent_components\n  ${ROWS_REMOVED_BY_FILTER_LABEL} 32 rows`;
    expect(() => requireRowsRemovedByFilter(garbled)).toThrow(
      NOT_BARE_INTEGER_RE
    );
  });

  it("throws on a non-numeric metric value", () => {
    const garbled = `Seq Scan on agent_components\n  ${ROWS_REMOVED_BY_FILTER_LABEL} unknown`;
    expect(() => requireRowsRemovedByFilter(garbled)).toThrow(
      NOT_BARE_INTEGER_RE
    );
  });

  it("throws on a negative metric value", () => {
    const garbled = `Seq Scan on agent_components\n  ${ROWS_REMOVED_BY_FILTER_LABEL} -1`;
    expect(() => requireRowsRemovedByFilter(garbled)).toThrow(
      NOT_BARE_INTEGER_RE
    );
  });
});

describe("requireIndexPredicate", () => {
  it("reads Index Cond off the bitmap-index child of the relation's heap scan", () => {
    const predicate = requireIndexPredicate(BITMAP_PLAN, "agent_components");
    expect(predicate).toContain("organization_id");
    expect(predicate).toContain("pack_id");
  });

  it("reads Index Cond off the scan node itself for a plain index scan", () => {
    expect(requireIndexPredicate(HEALTHY_PLAN, "agent_components")).toContain(
      "pack_id"
    );
  });

  it("does NOT borrow another relation's Index Cond when the target scan has none", () => {
    const seqScanTarget = [
      "Nested Loop",
      "  ->  Index Scan using packs_pkey on packs",
      `        ${INDEX_COND_LABEL} (id = $1)`,
      "  ->  Seq Scan on agent_components",
      `        ${ROWS_REMOVED_BY_FILTER_LABEL} 2388`,
    ].join("\n");
    expect(() =>
      requireIndexPredicate(seqScanTarget, "agent_components")
    ).toThrow(NO_INDEX_COND_RE);
  });

  it("throws when a BitmapAnd exposes several Index Cond lines rather than picking one", () => {
    const bitmapAnd = [
      "Bitmap Heap Scan on agent_components",
      "  Recheck Cond: (organization_id = $1)",
      "  ->  BitmapAnd",
      "        ->  Bitmap Index Scan on agent_components_organization_id_idx",
      `              ${INDEX_COND_LABEL} (organization_id = $1)`,
      "        ->  Bitmap Index Scan on agent_components_pack_id_idx",
      `              ${INDEX_COND_LABEL} (pack_id = ANY ($2))`,
    ].join("\n");
    expect(() => requireIndexPredicate(bitmapAnd, "agent_components")).toThrow(
      AMBIGUOUS_INDEX_COND_RE
    );
  });

  it("stops at the bitmap scan's sibling so a later node cannot supply the predicate", () => {
    const withSibling = [
      "Nested Loop",
      "  ->  Bitmap Heap Scan on agent_components",
      "        Recheck Cond: (organization_id = $1)",
      "  ->  Index Scan using packs_pkey on packs",
      `        ${INDEX_COND_LABEL} (id = $1)`,
    ].join("\n");
    expect(() =>
      requireIndexPredicate(withSibling, "agent_components")
    ).toThrow(NO_INDEX_COND_RE);
  });

  it("ignores a SubPlan attached to the bitmap heap scan, which scans another relation", () => {
    const withSubPlan = [
      "Bitmap Heap Scan on session_detail sd",
      "  Recheck Cond: (organization_id = $1)",
      "  ->  Bitmap Index Scan on session_detail_org_last_activity_idx",
      `        ${INDEX_COND_LABEL} (organization_id = $1)`,
      "  SubPlan 2",
      "    ->  Bitmap Heap Scan on artifact_links prl",
      "          Recheck Cond: (link_type = 'RELATES_TO'::\"LinkType\")",
      "          ->  Bitmap Index Scan on artifact_links_parent_rank_idx",
      `                ${INDEX_COND_LABEL} (link_type = 'RELATES_TO'::"LinkType")`,
    ].join("\n");
    expect(requireIndexPredicate(withSubPlan, "session_detail")).toContain(
      "organization_id"
    );
  });

  it("does not let an attached SubPlan supply the predicate the scan lacks", () => {
    const onlySubPlan = [
      "Bitmap Heap Scan on session_detail sd",
      "  Recheck Cond: (organization_id = $1)",
      "  SubPlan 1",
      "    ->  Index Scan using artifact_links_pkey on artifact_links prl",
      `          ${INDEX_COND_LABEL} (id = $2)`,
    ].join("\n");
    expect(() => requireIndexPredicate(onlySubPlan, "session_detail")).toThrow(
      NO_INDEX_COND_RE
    );
  });

  it("throws when no node scans the relation at all", () => {
    expect(() => requireIndexPredicate(BITMAP_PLAN, "sessions")).toThrow(
      NO_SCAN_NODE_RE
    );
  });
});
