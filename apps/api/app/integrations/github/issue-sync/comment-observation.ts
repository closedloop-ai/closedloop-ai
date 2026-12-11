import type { Prisma } from "@repo/database";

export function observeGitHubIssueComment(input: {
  source: { body: string; updated_at: string; user: { id: number } | null };
  historical: boolean;
  deleted: boolean;
  existing: {
    deleted: boolean;
    observedAt: Date | null;
    publication: Prisma.JsonValue;
  } | null;
}) {
  const existing = input.existing;
  if (!existing) {
    return input.deleted ? "ignore" : "apply";
  }
  if (existing.deleted) {
    return "ignore";
  }
  if (input.deleted) {
    return "apply";
  }
  if (
    existing.observedAt &&
    existing.observedAt > new Date(input.source.updated_at)
  ) {
    return "ignore";
  }
  if (
    existing.observedAt?.getTime() ===
      new Date(input.source.updated_at).getTime() &&
    githubIssueCommentBaselineBody(existing.publication) === input.source.body
  ) {
    return "ignore";
  }
  const publication = existing.publication;
  if (
    publication &&
    typeof publication === "object" &&
    !Array.isArray(publication) &&
    publication.publishedBody === input.source.body &&
    publication.githubUserId === String(input.source.user?.id)
  ) {
    return "echo";
  }
  return "apply";
}

export function githubIssueCommentBaselineBody(
  publication: Prisma.JsonValue
): string | undefined {
  if (
    !(
      publication &&
      typeof publication === "object" &&
      !Array.isArray(publication)
    )
  ) {
    return undefined;
  }
  if (typeof publication.publishedBody === "string") {
    return publication.publishedBody;
  }
  return typeof publication.body === "string" ? publication.body : undefined;
}
