import { normalizePullRequestLabelName } from "@repo/api/src/types/pull-request-label";
import { TagColor } from "@repo/api/src/types/tag";
import type { Prisma } from "@repo/database";
import { z } from "zod";
import { mergeGitHubMembershipSet, sourceLabelColor } from "./label-projection";

const labelsSchema = z.array(
  z.union([
    z.string().min(1).max(50),
    z
      .object({
        name: z.string().min(1).max(50),
        color: z
          .string()
          .regex(/^[a-f0-9]{6}$/i)
          .optional(),
      })
      .passthrough(),
  ])
);

export async function importIssueTags(
  db: Prisma.TransactionClient,
  organizationId: string,
  artifactId: string,
  actorId: string,
  raw: unknown,
  baseline: Prisma.JsonValue | undefined
) {
  const labels = labelsSchema.parse(raw ?? []);
  const remote = labels.map((label) =>
    normalizePullRequestLabelName(
      typeof label === "string" ? label : label.name
    )
  );
  const prior =
    baseline &&
    typeof baseline === "object" &&
    !Array.isArray(baseline) &&
    Array.isArray(baseline.labels)
      ? baseline.labels.filter(
          (value): value is string => typeof value === "string"
        )
      : [];
  const local = await db.tagArtifact.findMany({
    where: {
      artifactId,
      artifact: { organizationId },
      tag: { organizationId },
    },
    include: { tag: true },
  });
  const desired = new Set(
    mergeGitHubMembershipSet(
      prior,
      local.map((row) => normalizePullRequestLabelName(row.tag.name)),
      remote
    )
  );
  const sourceTags: { tagId: string; artifactId: string }[] = [];
  for (const label of labels) {
    const name = typeof label === "string" ? label : label.name;
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`github-label:${organizationId}:${normalizePullRequestLabelName(name)}`}, 0::bigint))`;
    let tag = await db.tag.findFirst({
      where: { organizationId, name: { equals: name, mode: "insensitive" } },
      select: { id: true },
    });
    if (!tag) {
      tag = await db.tag.create({
        data: {
          organizationId,
          name,
          color:
            typeof label !== "string" && label.color
              ? sourceLabelColor(label.color)
              : TagColor.Blue,
          createdById: actorId,
        },
        select: { id: true },
      });
    }
    if (desired.has(normalizePullRequestLabelName(name))) {
      sourceTags.push({ tagId: tag.id, artifactId });
    }
  }
  await db.tagArtifact.createMany({ data: sourceTags, skipDuplicates: true });
  const removals = local
    .filter((row) => !desired.has(normalizePullRequestLabelName(row.tag.name)))
    .map((row) => row.id);
  if (removals.length) {
    await db.tagArtifact.deleteMany({
      where: {
        id: { in: removals },
        artifact: { organizationId },
        tag: { organizationId },
      },
    });
  }
  return remote;
}
