const PROOF_READ_MARKER = "AS scoped(branch_id)";

export function mockPullRequestCommentProofRows(
  sql: string,
  values: readonly unknown[]
): { branchId: string }[] | undefined {
  if (!sql.includes(PROOF_READ_MARKER)) {
    return;
  }
  const requested = values.find((value) => Array.isArray(value));
  if (!Array.isArray(requested)) {
    return [];
  }
  return requested
    .filter((branchId) => typeof branchId === "string")
    .map((branchId) => ({ branchId }));
}
