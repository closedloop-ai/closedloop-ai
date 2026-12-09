import "server-only";

import {
  BranchPersonProvider,
  branchPersonKey,
} from "@repo/api/src/types/branch-identity";
import { isGitHubShadowClerkId } from "@/app/comments/github-shadow-identity";
import { displayUserName } from "@/lib/user-display-name";
import type { EvidenceAuthor } from "./author-evidence-order";

export const CLOSED_LOOP_AUTHOR_USER_SELECT = {
  id: true,
  clerkId: true,
  email: true,
  firstName: true,
  lastName: true,
} as const;

export function closedLoopUserAuthor(
  user: {
    id: string;
    clerkId: string;
    email: string;
    firstName: string | null;
    lastName: string | null;
  },
  evidenceAt: Date
): EvidenceAuthor | null {
  if (isGitHubShadowClerkId(user.clerkId)) {
    return null;
  }
  return {
    key: branchPersonKey({
      provider: BranchPersonProvider.ClosedLoop,
      id: user.id,
      userId: user.id,
    }),
    name: displayUserName(user),
    evidenceAt,
  };
}
