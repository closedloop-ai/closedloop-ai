const BRANCH_DETAIL_PATH_PATTERN = /^\/branches\/branch-(\d+)$/;

export type BranchDetailTarget = {
  id: string;
  index: number;
};

export function branchApiPath(pathname: string): string {
  return pathname.startsWith("/api/branches")
    ? pathname.slice("/api".length)
    : pathname;
}

export function parseBranchDetailPath(
  pathname: string
): BranchDetailTarget | null {
  const digits = BRANCH_DETAIL_PATH_PATTERN.exec(branchApiPath(pathname))?.[1];
  if (digits === undefined) {
    return null;
  }
  return { id: `branch-${digits}`, index: Number(digits) };
}

export const BranchDetailSubResource = {
  Comments: "comments",
  SelectedPullRequest: "selected-pull-request",
  Trace: "trace",
} as const;
export type BranchDetailSubResource =
  (typeof BranchDetailSubResource)[keyof typeof BranchDetailSubResource];

export type BranchDetailRouteTarget = {
  id: string;
  subResource: BranchDetailSubResource | null;
};

const SUB_RESOURCE_TAKES_TAIL: Record<BranchDetailSubResource, boolean> = {
  [BranchDetailSubResource.Comments]: false,
  [BranchDetailSubResource.SelectedPullRequest]: true,
  [BranchDetailSubResource.Trace]: false,
};

const BRANCH_DETAIL_ROUTE_PATTERN =
  /^\/branches\/(?<id>branch-[\w-]+)(?:\/(?<subResource>[^/]+)(?<tail>\/[^/]+)?)?$/;

export function parseBranchDetailRoute(
  pathname: string
): BranchDetailRouteTarget | null {
  const groups = BRANCH_DETAIL_ROUTE_PATTERN.exec(
    branchApiPath(pathname)
  )?.groups;
  if (groups?.id === undefined) {
    return null;
  }
  const id = groups.id;
  if (groups.subResource === undefined) {
    return { id, subResource: null };
  }
  const subResource = Object.values(BranchDetailSubResource).find(
    (member) => member === groups.subResource
  );
  if (subResource === undefined) {
    return null;
  }
  const hasTail = groups.tail !== undefined;
  return SUB_RESOURCE_TAKES_TAIL[subResource] === hasTail
    ? { id, subResource }
    : null;
}

export const BranchFixtureSubResource = {
  Comments: "comments",
  SelectedPullRequest: "selected-pull-request",
  Trace: "trace",
  TraceComments: "trace-comments",
} as const;
export type BranchFixtureSubResource =
  (typeof BranchFixtureSubResource)[keyof typeof BranchFixtureSubResource];

export type BranchFixtureRouteTarget<
  T extends BranchFixtureSubResource = BranchFixtureSubResource,
> = {
  id: string;
  subResource: T | null;
};

const FIXTURE_SUB_RESOURCE_TAILS: Record<
  BranchFixtureSubResource,
  readonly string[]
> = {
  [BranchFixtureSubResource.Comments]: [],
  [BranchFixtureSubResource.SelectedPullRequest]: ["diff", "files"],
  [BranchFixtureSubResource.Trace]: [],
  [BranchFixtureSubResource.TraceComments]: [],
};

const BRANCH_COLLECTION_SEGMENTS: readonly string[] = ["analytics", "usage"];

const BRANCH_FIXTURE_ROUTE_PATTERN =
  /^\/branches\/(?<id>[^/]+)(?:\/(?<subResource>[^/]+)(?<tail>\/[^/]+)?)?$/;

export function resolveBranchFixtureRead<T extends BranchFixtureSubResource>(
  method: string,
  pathname: string,
  claimed: readonly T[]
): BranchFixtureRouteTarget<T> | null {
  if (method !== "GET") {
    return null;
  }
  const groups = BRANCH_FIXTURE_ROUTE_PATTERN.exec(
    branchApiPath(pathname)
  )?.groups;
  const id = groups?.id;
  if (id === undefined || BRANCH_COLLECTION_SEGMENTS.includes(id)) {
    return null;
  }
  if (groups?.subResource === undefined) {
    return { id, subResource: null };
  }
  const subResource = claimed.find((member) => member === groups.subResource);
  if (subResource === undefined) {
    return null;
  }
  const allowedTails = FIXTURE_SUB_RESOURCE_TAILS[subResource];
  const tail = groups.tail?.slice(1);
  const tailIsClaimed =
    tail === undefined
      ? allowedTails.length === 0
      : allowedTails.includes(tail);
  return tailIsClaimed ? { id, subResource } : null;
}
