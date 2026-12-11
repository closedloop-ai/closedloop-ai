import {
  normalizeRepoFullName,
  parseRepositoryFullName,
} from "@repo/api/src/types/branch-repository";
import { z } from "zod";

export function normalizeSelectedPullRequestInput(
  owner: string,
  repo: string,
  pullNumber: number
): NormalizedSelectedPullRequestInput | null {
  const parsed = selectedPullRequestInputSchema.safeParse({
    owner,
    repo,
    pullNumber,
  });
  if (!parsed.success) {
    return null;
  }
  const repositoryFullName = normalizeRepoFullName(
    `${parsed.data.owner}/${parsed.data.repo}`
  );
  const identity = parseRepositoryFullName(repositoryFullName);
  if (!identity) {
    return null;
  }
  return {
    owner: identity.owner,
    repo: identity.repo,
    pullNumber: parsed.data.pullNumber,
    repositoryFullName,
  };
}

function isRepositoryComponent(value: string): boolean {
  return !value.includes("/");
}

const selectedPullRequestInputSchema = z.object({
  owner: z.string().trim().min(1).refine(isRepositoryComponent),
  repo: z.string().trim().min(1).refine(isRepositoryComponent),
  pullNumber: z.number().int().positive(),
});

export type NormalizedSelectedPullRequestInput = {
  owner: string;
  repo: string;
  pullNumber: number;
  repositoryFullName: string;
};
