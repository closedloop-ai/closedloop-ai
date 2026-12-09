export type PullRequestLocInput = {
  additions?: number | null;
  deletions?: number | null;
  changedFiles?: number | null;
};

export function pullRequestLocData(input: PullRequestLocInput) {
  return {
    ...(input.additions === undefined ? {} : { additions: input.additions }),
    ...(input.deletions === undefined ? {} : { deletions: input.deletions }),
    ...(input.changedFiles === undefined
      ? {}
      : { changedFiles: input.changedFiles }),
  };
}
