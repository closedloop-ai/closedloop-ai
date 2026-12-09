export const POSTGRES_MAX_BIND_PARAMETERS = 32_767;

export const POSTGRES_MAX_ACCEPTED_BIND_PARAMETERS =
  POSTGRES_MAX_BIND_PARAMETERS - 1;

export const POSTGRES_MAX_VERBATIM_BIND_PARAMETERS = 65_536;

export const POSTGRES_MAX_ACCEPTED_VERBATIM_BIND_PARAMETERS =
  POSTGRES_MAX_VERBATIM_BIND_PARAMETERS - 1;

export function countPredicateBindParameters(predicate: unknown): number {
  if (predicate === undefined) {
    return 0;
  }
  if (
    predicate === null ||
    typeof predicate !== "object" ||
    predicate instanceof Date
  ) {
    return 1;
  }
  let total = 0;
  for (const nested of Object.values(predicate)) {
    total += countPredicateBindParameters(nested);
  }
  return total;
}
