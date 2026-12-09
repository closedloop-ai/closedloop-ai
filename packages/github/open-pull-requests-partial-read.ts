import {
  graphqlErrorEntries,
  graphqlErrorPaths,
  type PartialGraphqlEnvelope,
  recoverPartialGraphqlEnvelope,
} from "./provider-error-classification.ts";

export type OpenPullRequestsPartialRead = {
  graphqlErrorCount: number;
  paths: string[];
};

const REPORTED_GRAPHQL_ERROR_PATHS = 3;

export function recoverPartialOpenPullRequests(
  error: unknown
): PartialGraphqlEnvelope | null {
  return recoverPartialGraphqlEnvelope(error, hasPullRequestsConnection);
}

function hasPullRequestsConnection(
  value: unknown
): value is { repository: { pullRequests: object } } {
  const repository = (value as { repository?: unknown } | null)?.repository;
  const pullRequests = (repository as { pullRequests?: unknown } | null)
    ?.pullRequests;
  return typeof pullRequests === "object" && pullRequests !== null;
}

export function mergePartialRead(
  previous: OpenPullRequestsPartialRead | null,
  errors: readonly unknown[]
): OpenPullRequestsPartialRead {
  const paths = graphqlErrorPaths(errors, REPORTED_GRAPHQL_ERROR_PATHS);
  const count = errors.length;
  if (previous === null) {
    return { graphqlErrorCount: count, paths };
  }
  return {
    graphqlErrorCount: previous.graphqlErrorCount + count,
    paths: [...previous.paths, ...paths].slice(0, REPORTED_GRAPHQL_ERROR_PATHS),
  };
}

export const NOTHING_REFUSED = (_index: number) => false;

const PULL_REQUEST_NODES_PATH = ["repository", "pullRequests", "nodes"];

export function refusedPullRequestNodes(
  errors: readonly unknown[]
): (index: number) => boolean {
  if (errors.length === 0) {
    return NOTHING_REFUSED;
  }
  const refused = new Set<number>();
  for (const entry of errors) {
    const index = refusedPullRequestIndex(entry);
    if (index === null) {
      return () => true;
    }
    refused.add(index);
  }
  return (index: number) => refused.has(index);
}

function refusedPullRequestIndex(entry: unknown): number | null {
  const path = (entry as { path?: unknown } | null)?.path;
  if (!Array.isArray(path) || path.length <= PULL_REQUEST_NODES_PATH.length) {
    return null;
  }
  const rooted = PULL_REQUEST_NODES_PATH.every(
    (segment, position) => path[position] === segment
  );
  const index = path[PULL_REQUEST_NODES_PATH.length];
  if (!(rooted && typeof index === "number" && Number.isInteger(index))) {
    return null;
  }
  return index;
}

export function graphqlFailureDetail(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const paths = graphqlErrorPaths(
    graphqlErrorEntries(error),
    REPORTED_GRAPHQL_ERROR_PATHS
  );
  return paths.length > 0 ? `${message} (at ${paths.join(", ")})` : message;
}
