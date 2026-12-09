import {
  type ActivityFeedActor,
  ActivityFeedActorKind,
} from "@repo/api/src/types/artifact-activity-feed";
import { isHumanGitHubActor } from "@repo/api/src/types/branch-identity";
import { ThreadSource } from "@repo/api/src/types/comment";
import { GitHubActorType } from "@repo/api/src/types/github-actor";
import {
  githubAuthorDisplayName,
  parseGitHubAuthorProviderDetailActorType,
} from "@/app/comments/github-author-provider-detail";

export type CommentThreadActorRow = {
  createdById: string | null;
  source: string;
  comments: readonly {
    authorId: string;
    githubProjection: {
      externalAuthor: {
        providerDetail: unknown;
        providerLogin: string;
        displayName: string | null;
      } | null;
    } | null;
  }[];
};

export function commentThreadActivityActor(
  row: CommentThreadActorRow
): ActivityFeedActor {
  if (row.source !== ThreadSource.Github) {
    return { kind: ActivityFeedActorKind.Human, id: row.createdById };
  }
  const [root] = row.comments;
  const author = root?.githubProjection?.externalAuthor;
  const actorType = parseGitHubAuthorProviderDetailActorType(
    author?.providerDetail
  );
  const externalName = author ? githubAuthorDisplayName(author) : undefined;
  const named = externalName ? { externalName } : {};
  if (root && actorType === GitHubActorType.Bot) {
    return { kind: ActivityFeedActorKind.Agent, id: root.authorId, ...named };
  }
  if (root && isHumanGitHubActor(actorType)) {
    return { kind: ActivityFeedActorKind.Human, id: root.authorId, ...named };
  }
  return { kind: ActivityFeedActorKind.Human, id: row.createdById, ...named };
}
