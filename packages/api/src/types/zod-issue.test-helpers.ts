export function findIssue(
  issues: { path: PropertyKey[]; message: string; code: string }[],
  path: PropertyKey[]
) {
  return issues.find(
    (issue) => JSON.stringify(issue.path) === JSON.stringify(path)
  );
}
