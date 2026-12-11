import "server-only";

import { log } from "@repo/observability/log";

const CLERK_TIMESTAMP_GAP_EVENT =
  "organization_clerk_timestamp_unrepresentable";

const MAX_NAMED_ROWS = 10;

export const ClerkTimestampResource = {
  Memberships: "organization_memberships",
  Invitations: "organization_invitations",
} as const;

export type ClerkTimestampResource =
  (typeof ClerkTimestampResource)[keyof typeof ClerkTimestampResource];

export function logClerkTimestampGaps(params: {
  clerkOrgId: string;
  resource: ClerkTimestampResource;
  affectedRowIds: readonly string[];
}): void {
  if (params.affectedRowIds.length === 0) {
    return;
  }

  log.warn(CLERK_TIMESTAMP_GAP_EVENT, {
    clerkOrgId: params.clerkOrgId,
    resource: params.resource,
    affectedRows: params.affectedRowIds.length,
    rowIds: params.affectedRowIds.slice(0, MAX_NAMED_ROWS),
    rowIdsTruncated: params.affectedRowIds.length > MAX_NAMED_ROWS,
  });
}
