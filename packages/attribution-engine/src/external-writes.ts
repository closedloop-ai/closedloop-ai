import { readFile } from "node:fs/promises";
import { z } from "zod";
import { type Artifact, ArtifactKind } from "./evidence-terms.ts";

export type ExternalWrite = {
  branch: Artifact;
  worktree: string;
  time: string;
  session: string;
};

const externalWrite = z.object({
  branch: z.object({
    kind: z.literal(ArtifactKind.Branch),
    id: z.string().min(1),
    repo: z.string().min(1).optional(),
  }),
  worktree: z.string().min(1),
  time: z.string().min(1),
  session: z.string().min(1),
});

export async function readExternalWrites(
  path: string
): Promise<ExternalWrite[]> {
  const parsed: unknown = JSON.parse(await readFile(path, "utf8"));
  return z.array(externalWrite).parse(parsed);
}

export function externalBranch(
  writes: readonly ExternalWrite[] | undefined,
  directory: string
): { branch: Artifact; last: string } | undefined {
  const here = (writes ?? []).filter(({ worktree }) => worktree === directory);
  const named = here.filter(
    ({ branch }) =>
      branch.repo ||
      !here.some(({ branch: other }) => other.repo && other.id === branch.id)
  );
  const ids = new Set(
    named.map(({ branch }) => `${branch.repo ?? ""}/${branch.id}`)
  );
  const [only] = named;
  if (!only || ids.size !== 1) {
    return;
  }
  const last = here
    .filter(({ branch }) => branch.id === only.branch.id)
    .map(({ time }) => time)
    .sort()
    .at(-1);
  return last ? { branch: only.branch, last } : undefined;
}
