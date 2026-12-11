import { z } from "zod";
import { GitHubPRState } from "./github-status.ts";

export const ARTIFACT_LINKED_BRANCHES_ROUTE = "/artifact-links/linked-branches";

export const ARTIFACT_LINKED_BRANCHES_MAX_IDS = 100;

export const artifactLinkedBranchesQuerySchema = z.object({
  artifactIds: z
    .union([z.uuid().transform((id) => [id]), z.array(z.uuid())])
    .pipe(z.array(z.uuid()).min(1).max(ARTIFACT_LINKED_BRANCHES_MAX_IDS)),
});

export type ArtifactLinkedBranchesQuery = z.infer<
  typeof artifactLinkedBranchesQuerySchema
>;

export type ArtifactLinkedBranch = {
  branchArtifactId: string;
  pullRequest: { number: number; state: GitHubPRState | null } | null;
};

export type ArtifactLinkedBranchesEntry = {
  artifactId: string;
  branches: ArtifactLinkedBranch[];
};

export type ArtifactLinkedBranchesResponse = {
  results: ArtifactLinkedBranchesEntry[];
};

export function normalizeArtifactLinkedBranchesResponse(
  raw: unknown
): ArtifactLinkedBranchesResponse {
  const parsed = wireResponseSchema.parse(raw);
  return {
    results: parsed.results.flatMap((candidate) => {
      const entry = entrySchema.safeParse(candidate);
      return entry.success ? [entry.data] : [];
    }),
  };
}

const branchesSchema = z.array(
  z.object({
    branchArtifactId: z.uuid(),
    pullRequest: z
      .object({
        number: z.number().int().positive().refine(Number.isSafeInteger),
        state: z.enum(GitHubPRState).nullable().catch(null),
      })
      .nullable(),
  })
);

const entrySchema = z.looseObject({
  artifactId: z.uuid(),
  branches: branchesSchema,
});

const wireResponseSchema = z.looseObject({ results: z.array(z.unknown()) });
