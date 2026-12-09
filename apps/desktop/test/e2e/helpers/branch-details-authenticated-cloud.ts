import { generateKeyPairSync } from "node:crypto";
import fs from "node:fs";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import path from "node:path";
import { type ElectronApplication, expect } from "@playwright/test";
import {
  type ArtifactCollaboratorBatchResponse,
  CollaboratorArtifactType,
} from "@repo/api/src/types/artifact-collaborators.ts";
import type {
  BranchAnalytics,
  BranchListResponse,
  BranchPageDetail,
} from "@repo/api/src/types/branch";
import type { BranchTraceResponse } from "@repo/api/src/types/branch-trace";
import { CommentSurface } from "@repo/api/src/types/comment.ts";
import { GitHubRepositorySource } from "@repo/api/src/types/github.ts";
import {
  GitHubFetchCredentialType,
  GitHubFetchMechanism,
  GitHubFetchTrigger,
} from "@repo/api/src/types/github-read-model.ts";
import {
  RepositoryDefaultAvailability,
  RepositoryDefaultCompleteness,
  RepositoryDefaultSource,
} from "@repo/api/src/types/repository-default-identity.ts";
import { VcsProviderKind } from "@repo/api/src/types/vcs-provider-kind.ts";
import { artifactCollaboratorBatchFixture } from "@repo/app/shared/__tests__/fixtures/artifact-collaborators.ts";
import { z } from "zod";
import { branchActivityPage } from "../../../../../e2e/helpers/branch-details-comprehensive-activity";
import {
  commentsFor,
  nativeComment,
  sessionNativeComment,
  timingIncompleteTraceResponse,
  traceResponse,
} from "../../../../../e2e/helpers/branch-details-comprehensive-comments-trace";
import {
  ACTIVE_PR,
  BRANCH_ID,
  detailFor,
  filesFor,
  HISTORICAL_PR,
  timingIncompleteDetailFor,
} from "../../../../../e2e/helpers/branch-details-comprehensive-data";
import { makeListResponse } from "../../../../../e2e/helpers/branches-surface-fixtures";
import { evaluateElectronSynchronously } from "./evaluate-electron-synchronously";
import {
  type FakeComputeTargetRegister,
  routeUnmodeledComputeTargetRegister,
} from "./fake-compute-target-register";

export const AUTHENTICATED_ACCESS_TOKEN = "desktop-branch-details-access-token";
const REFRESH_TOKEN = "desktop-branch-details-refresh-token";
const ROTATED_REFRESH_TOKEN = "desktop-branch-details-rotated-refresh-token";
export const AUTHENTICATED_USER_ID = "desktop-branch-details-user";
export const AUTHENTICATED_ORGANIZATION_ID =
  "desktop-branch-details-organization";
const TOKEN_EXPIRY = "2027-08-07T00:00:00.000Z";
export const AUTHENTICATED_GATEWAY_ID = "44734473-4473-4473-8473-447344734473";

export const CLOUD_COLLABORATOR_ARTIFACT_IDS = [
  "55555555-5555-4555-8555-555555555551",
  "55555555-5555-4555-8555-555555555552",
] as const;

export type AuthenticatedCloudRequest = {
  authorization: string | null;
  method: string;
  pathname: string;
  search: string;
};

export type AuthenticatedBranchCloudServer = {
  close: () => Promise<void>;
  origin: string;
  requests: AuthenticatedCloudRequest[];
};

type AuthenticatedBranchCloudServerOptions = {
  collaboratorsFactory?: (
    artifactType: CollaboratorArtifactType,
    artifactIds: readonly string[]
  ) => ArtifactCollaboratorBatchResponse;

  analyticsFactory?: () => BranchAnalytics;

  detailFactory?: (pullRequestNumber: number) => BranchPageDetail;

  detailProjector?: (detail: BranchPageDetail) => BranchPageDetail;

  listFactory?: () => BranchListResponse;

  repositoryFullNames?: readonly string[];
  timingIncomplete?: boolean;
  traceFactory?: () => BranchTraceResponse;

  extraRoutes?: (request: IncomingMessage, response: ServerResponse) => boolean;

  computeTargetRegister?: FakeComputeTargetRegister;
};

export async function seedAuthenticatedDesktopSession(
  app: ElectronApplication,
  userDataDir: string
): Promise<void> {
  const { privateKey } = generateKeyPairSync("ed25519");
  const privateKeyPkcs8Pem = privateKey
    .export({ format: "pem", type: "pkcs8" })
    .toString();

  let encrypted!: { session: string; signingKey: string };
  await expect(async () => {
    encrypted = await evaluateElectronSynchronously(
      app,
      ({ safeStorage }, payload) => {
        if (!safeStorage.isEncryptionAvailable()) {
          throw new Error("Electron safeStorage is unavailable for auth E2E.");
        }
        return {
          session: safeStorage
            .encryptString(payload.serializedSession)
            .toString("base64"),
          signingKey: safeStorage
            .encryptString(payload.privateKeyPkcs8Pem)
            .toString("base64"),
        };
      },
      {
        privateKeyPkcs8Pem,
        serializedSession: JSON.stringify(
          createAuthenticatedDesktopSessionRecord()
        ),
      },
      encryptedDesktopSeedSchema
    );
  }).toPass({ intervals: [100, 250, 500], timeout: 10_000 });

  fs.writeFileSync(
    path.join(userDataDir, "desktop-session.json"),
    JSON.stringify({ encryptedSession: encrypted.session }),
    "utf8"
  );
  fs.writeFileSync(
    path.join(userDataDir, "desktop-gateway-signing-keys.json"),
    JSON.stringify({
      encryptedPrivateKeysByGatewayId: {
        [AUTHENTICATED_GATEWAY_ID]: encrypted.signingKey,
      },
    }),
    "utf8"
  );
}

export async function startAuthenticatedBranchCloudServer(
  options: AuthenticatedBranchCloudServerOptions = {}
): Promise<AuthenticatedBranchCloudServer> {
  const requests: AuthenticatedCloudRequest[] = [];
  const server = createServer((request, response) => {
    const requestUrl = new URL(request.url ?? "/", "http://127.0.0.1");
    requests.push({
      authorization: request.headers.authorization ?? null,
      method: request.method ?? "GET",
      pathname: requestUrl.pathname,
      search: requestUrl.search,
    });
    routeRequest(request, response, options);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Authenticated Branch cloud server did not bind.");
  }
  return {
    origin: `http://127.0.0.1:${address.port}`,
    requests,
    close: () => closeServer(server),
  };
}

export function routeDesktopSessionRefresh(
  request: IncomingMessage,
  response: ServerResponse,
  organizationId = AUTHENTICATED_ORGANIZATION_ID
): boolean {
  const pathname = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
  if (!(request.method === "POST" && pathname === "/desktop/session/refresh")) {
    return false;
  }
  writeJson(response, {
    accessToken: AUTHENTICATED_ACCESS_TOKEN,
    accessTokenExpiresAt: TOKEN_EXPIRY,
    refreshToken: ROTATED_REFRESH_TOKEN,
    refreshTokenExpiresAt: TOKEN_EXPIRY,
    userId: AUTHENTICATED_USER_ID,
    organizationId,
  });
  return true;
}

export function isAuthenticatedBranchRequest(
  request: Pick<AuthenticatedCloudRequest, "authorization" | "pathname">
): boolean {
  return (
    request.pathname.startsWith(`/branches/${BRANCH_ID}`) &&
    request.authorization === `Bearer ${AUTHENTICATED_ACCESS_TOKEN}`
  );
}

function routeRequest(
  request: IncomingMessage,
  response: ServerResponse,
  options: AuthenticatedBranchCloudServerOptions
): void {
  const requestUrl = new URL(request.url ?? "/", "http://127.0.0.1");
  const pathname = requestUrl.pathname;
  if (routeDesktopClientHandshake(request, response, options)) {
    return;
  }
  if (pathname === "/artifacts/collaborators") {
    routeCollaborators(
      request,
      response,
      requestUrl,
      options.collaboratorsFactory
    );
    return;
  }
  if (
    pathname.startsWith("/branches") &&
    request.headers.authorization !== `Bearer ${AUTHENTICATED_ACCESS_TOKEN}`
  ) {
    rejectUnauthorized(response);
    return;
  }
  if (options.extraRoutes?.(request, response)) {
    return;
  }
  if (request.method !== "GET") {
    rejectNotFound(response);
    return;
  }
  if (
    routeRepositoryAuthorityRequest(
      pathname,
      response,
      options.repositoryFullNames ?? []
    ) ||
    routeBranchListRequest(
      pathname,
      response,
      options.listFactory,
      options.analyticsFactory
    )
  ) {
    return;
  }
  if (pathname === `/branches/${BRANCH_ID}`) {
    const pullRequestNumber = selectedPullRequestNumber(requestUrl);
    let detail = detailFor(pullRequestNumber);
    if (options.timingIncomplete) {
      detail = timingIncompleteDetailFor(pullRequestNumber);
    } else if (options.detailFactory) {
      detail = options.detailFactory(pullRequestNumber);
    }
    writeApiResult(response, projectDetail(detail, options.detailProjector));
    return;
  }
  if (pathname === `/branches/${BRANCH_ID}/comments`) {
    writeApiResult(
      response,
      commentsFor(selectedPullRequestNumber(requestUrl))
    );
    return;
  }
  if (pathname === `/branches/${BRANCH_ID}/selected-pull-request/files`) {
    writeApiResult(response, filesFor(selectedPullRequestNumber(requestUrl)));
    return;
  }
  if (pathname === `/branches/${BRANCH_ID}/trace`) {
    writeApiResult(response, branchTraceFixture(options));
    return;
  }
  if (pathname === `/branches/${BRANCH_ID}/activity`) {
    writeApiResult(response, branchActivityPage());
    return;
  }
  if (routeTraceCommentRequest(requestUrl, response)) {
    return;
  }
  rejectNotFound(response);
}

function routeDesktopClientHandshake(
  request: IncomingMessage,
  response: ServerResponse,
  options: AuthenticatedBranchCloudServerOptions
): boolean {
  const routeRegister =
    options.computeTargetRegister?.route ?? routeUnmodeledComputeTargetRegister;
  return (
    routeDesktopSessionRefresh(request, response) ||
    routeRegister(request, response)
  );
}

function routeCollaborators(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  factory: AuthenticatedBranchCloudServerOptions["collaboratorsFactory"]
): void {
  if (
    request.headers.authorization !== `Bearer ${AUTHENTICATED_ACCESS_TOKEN}`
  ) {
    rejectUnauthorized(response);
    return;
  }
  const artifactType = url.searchParams.get("artifactType");
  const ids = url.searchParams.getAll("artifactIds");
  if (
    request.method !== "GET" ||
    (artifactType !== CollaboratorArtifactType.Branch &&
      artifactType !== CollaboratorArtifactType.Session)
  ) {
    rejectNotFound(response);
    return;
  }
  if (factory) {
    writeApiResult(response, factory(artifactType, ids));
    return;
  }
  if (ids.join() !== CLOUD_COLLABORATOR_ARTIFACT_IDS.join()) {
    rejectNotFound(response);
    return;
  }
  writeApiResult(response, artifactCollaboratorBatchFixture(artifactType, ids));
}

function selectedPullRequestNumber(requestUrl: URL): number {
  const requested = Number(requestUrl.searchParams.get("pullRequestNumber"));
  return requested === HISTORICAL_PR ? HISTORICAL_PR : ACTIVE_PR;
}

function projectDetail(
  detail: BranchPageDetail,
  projector: AuthenticatedBranchCloudServerOptions["detailProjector"]
): BranchPageDetail {
  return projector?.(detail) ?? detail;
}

export function writeApiResult(response: ServerResponse, data: unknown): void {
  writeJson(response, { success: true, data });
}

function writeJson(response: ServerResponse, data: unknown): void {
  response.setHeader("Content-Type", "application/json");
  response.end(JSON.stringify(data));
}

export function rejectNotFound(response: ServerResponse): void {
  response.statusCode = 404;
  writeApiResult(response, { error: "not found" });
}

export function rejectUnauthorized(response: ServerResponse): void {
  response.statusCode = 401;
  writeApiResult(response, { error: "unauthorized" });
}

export async function closeServer(server: Server): Promise<void> {
  await new Promise<void>((resolve, rejectClose) => {
    server.close((error) => {
      if (error) {
        rejectClose(error);
        return;
      }
      resolve();
    });
  });
}

function authenticatedRepositoryFixture(fullName: string, index: number) {
  const providerRepositoryId = `desktop-authenticated-repository-${index}`;
  return {
    id: providerRepositoryId,
    fullName,
    githubRepoId: providerRepositoryId,
    source: GitHubRepositorySource.Installation,
    repositoryDefaultAuthority: completeRepositoryAuthority(
      fullName,
      providerRepositoryId
    ),
  };
}

function routeRepositoryAuthorityRequest(
  pathname: string,
  response: ServerResponse,
  repositoryFullNames: readonly string[]
): boolean {
  const repositoryFixtures = repositoryFullNames.map(
    authenticatedRepositoryFixture
  );
  if (pathname === "/integrations/github/repositories") {
    writeJson(response, repositoryFixtures);
    return true;
  }
  const repository = repositoryFixtures.find((candidate) =>
    pathname.startsWith(
      `/integrations/github/repositories/${candidate.githubRepoId}/`
    )
  );
  if (repository && pathname.endsWith("/branches")) {
    writeJson(response, { branches: [] });
    return true;
  }
  return false;
}

function routeBranchListRequest(
  pathname: string,
  response: ServerResponse,
  listFactory: AuthenticatedBranchCloudServerOptions["listFactory"],
  analyticsFactory: AuthenticatedBranchCloudServerOptions["analyticsFactory"]
): boolean {
  if (pathname === "/branches" && listFactory) {
    writeApiResult(response, asServerPage(listFactory()));
    return true;
  }
  if (pathname === "/branches/analytics" && analyticsFactory) {
    writeApiResult(response, analyticsFactory());
    return true;
  }
  return false;
}

function branchTraceFixture(
  options: AuthenticatedBranchCloudServerOptions
): BranchTraceResponse {
  if (options.timingIncomplete) {
    return timingIncompleteTraceResponse();
  }
  return options.traceFactory?.() ?? traceResponse();
}

function isBranchCommentBatchRequest(requestUrl: URL): boolean {
  return (
    requestUrl.pathname === `/branches/${BRANCH_ID}/trace-comments` &&
    requestUrl.searchParams.get("surface") === CommentSurface.BranchTimeline &&
    requestUrl.searchParams.get("includeSessions") === "true"
  );
}

function routeTraceCommentRequest(
  requestUrl: URL,
  response: ServerResponse
): boolean {
  if (!requestUrl.pathname.endsWith("/trace-comments")) {
    return false;
  }
  if (isBranchCommentBatchRequest(requestUrl)) {
    writeApiResult(response, [
      nativeComment(CommentSurface.BranchTimeline),
      sessionNativeComment(),
    ]);
  } else {
    writeApiResult(response, []);
  }
  return true;
}

const encryptedDesktopSeedSchema = z
  .object({ session: z.string().min(1), signingKey: z.string().min(1) })
  .strict();

export function createAuthenticatedDesktopSessionRecord(
  organizationId = AUTHENTICATED_ORGANIZATION_ID
) {
  return {
    refreshToken: REFRESH_TOKEN,
    refreshTokenExpiresAt: TOKEN_EXPIRY,
    userId: AUTHENTICATED_USER_ID,
    organizationId,
    gatewayId: AUTHENTICATED_GATEWAY_ID,
  };
}

function completeRepositoryAuthority(
  fullName: string,
  providerRepositoryId: string
) {
  return {
    repository: {
      provider: VcsProviderKind.GitHub,
      providerRepositoryId,
      fullName,
    },
    evidence: {
      availability: RepositoryDefaultAvailability.Available,
      completeness: RepositoryDefaultCompleteness.Complete,
      defaultBranch: "main",
    },
    provenance: {
      source: RepositoryDefaultSource.InstallationRepositoriesRest,
      mechanism: GitHubFetchMechanism.Rest,
      trigger: GitHubFetchTrigger.SurfaceOpen,
      credentialType: GitHubFetchCredentialType.GitHubApp,
      observationKey: `desktop-e2e:${fullName}`,
      observedAt: "2026-08-11T12:00:00.000Z",
    },
  };
}

function asServerPage(list: BranchListResponse): BranchListResponse {
  if (list.pageInfo !== undefined) {
    return list;
  }
  const { viewerScope: _viewerScope, ...page } = makeListResponse([
    ...list.items,
  ]);
  return { ...list, ...page };
}
