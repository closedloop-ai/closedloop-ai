export const DELIVERY_COVERAGE_LOC_FIELDS = [
  { field: "additions", column: "additions" },
  { field: "deletions", column: "deletions" },
] as const;

export type DeliveryCoverageLocField =
  (typeof DELIVERY_COVERAGE_LOC_FIELDS)[number]["field"];

export type DeliveryCoverageLocDetail = {
  [Field in DeliveryCoverageLocField]: number | null;
};

export type DeliveryCoverageDetail = DeliveryCoverageLocDetail & {
  isCurrent: boolean;
};

export function hasCompleteDeliveryCoverageLoc(
  detail: DeliveryCoverageLocDetail
): boolean {
  return DELIVERY_COVERAGE_LOC_FIELDS.every(
    ({ field }) => detail[field] !== null
  );
}

export function isDeliveryCoverageCovered(
  detail: DeliveryCoverageDetail
): boolean {
  return hasCompleteDeliveryCoverageLoc(detail) || detail.isCurrent;
}
