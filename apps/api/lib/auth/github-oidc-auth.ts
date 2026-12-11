import { FEATURE_FLAG_SNAPSHOT_OIDC_AUDIENCE } from "@repo/api/src/types/feature-flag-snapshot";
import { log } from "@repo/observability/log";
import type { JWTVerifyGetKey } from "jose";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { z } from "zod";

const GITHUB_OIDC_ISSUER = "https://token.actions.githubusercontent.com";
const GITHUB_OIDC_JWKS_URL = new URL(
  "https://token.actions.githubusercontent.com/.well-known/jwks"
);
const GITHUB_OIDC_REPOSITORY = "closedloop-ai/closedloop-ai";
const TRUSTED_REF = "refs/heads/main";

function workflowPath(workflowFile: string): string {
  return `${GITHUB_OIDC_REPOSITORY}/.github/workflows/${workflowFile}`;
}

function trustedMainWorkflowRef(workflowFile: string): string {
  return `${workflowPath(workflowFile)}@${TRUSTED_REF}`;
}

export const GitHubOidcCaller = {
  PreviewSchemaCleanup: {
    audience: "closedloop-preview-schema-cleanup",
    anyRefWorkflowPrefix: `${workflowPath("cleanup-preview-schemas.yml")}@`,
  },
  PreviewSchemaEnsure: {
    audience: "closedloop-preview-schema-ensure",
    workflowRefs: [
      trustedMainWorkflowRef("staging-integration-tests.yml"),
      trustedMainWorkflowRef("api-ecs-preview.yml"),
      trustedMainWorkflowRef("vibe-environment.yml"),
    ],
  },
  PreviewSchemaSeed: {
    audience: "closedloop-preview-schema-seed",
    workflowRefs: [trustedMainWorkflowRef("staging-integration-tests.yml")],
  },
  PreviewSchemaVibeEnvironment: {
    audience: "closedloop-preview-schema-vibe-environment",
    workflowRefs: [trustedMainWorkflowRef("vibe-environment.yml")],
  },
  PreviewSchemaFeatureFlagSnapshot: {
    audience: FEATURE_FLAG_SNAPSHOT_OIDC_AUDIENCE,
    workflowRefs: [trustedMainWorkflowRef("vibe-environment.yml")],
  },
  PreviewSchemaVibeInventory: {
    audience: "closedloop-preview-schema-vibe-inventory",
    workflowRefs: [trustedMainWorkflowRef("prototype-pin-alias.yml")],
  },
  PreviewSchemaAppliedMigrations: {
    audience: "closedloop-preview-schema-applied-migrations",
    workflowRefs: [
      trustedMainWorkflowRef("deploy-production.yml"),
      trustedMainWorkflowRef("stage-migrated-ref.yml"),
    ],
  },
} as const;

export type GitHubOidcCallerConfig =
  (typeof GitHubOidcCaller)[keyof typeof GitHubOidcCaller];

const defaultJwks = createRemoteJWKSet(GITHUB_OIDC_JWKS_URL);

const githubOidcClaimsSchema = z.object({
  aud: z.union([z.string(), z.array(z.string())]),
  job_workflow_ref: z.string(),
  repository: z.string(),
});

type ValidateGitHubOidcTokenOptions = {
  jwks?: JWTVerifyGetKey;
  caller?: GitHubOidcCallerConfig;
};

function extractBearerToken(request: Request): string | null {
  const authHeader = request.headers.get("authorization");
  const token = authHeader?.startsWith("Bearer ")
    ? authHeader.slice("Bearer ".length)
    : null;
  return token || null;
}

function hasExpectedAudience(
  audience: string | string[],
  expected: string
): boolean {
  return Array.isArray(audience)
    ? audience.includes(expected)
    : audience === expected;
}

function isTrustedWorkflowRef(
  caller: GitHubOidcCallerConfig,
  jobWorkflowRef: string
): boolean {
  if ("workflowRefs" in caller) {
    const trusted: readonly string[] = caller.workflowRefs;
    return trusted.includes(jobWorkflowRef);
  }
  return jobWorkflowRef.startsWith(caller.anyRefWorkflowPrefix);
}

function forbiddenClaimResponse(
  claim: "aud" | "job_workflow_ref" | "repository",
  received: unknown
): Response {
  log.warn("[github-oidc-auth] token claim check failed", {
    claim,
    received,
  });
  return new Response("Forbidden", { status: 403 });
}

export const validateGitHubOidcToken = async (
  request: Request,
  opts?: ValidateGitHubOidcTokenOptions
): Promise<Response | null> => {
  const caller = opts?.caller ?? GitHubOidcCaller.PreviewSchemaCleanup;
  const token = extractBearerToken(request);
  if (!token) {
    return new Response("Unauthorized", { status: 401 });
  }

  const jwks = opts?.jwks ?? defaultJwks;

  let claims: z.infer<typeof githubOidcClaimsSchema>;
  try {
    const result = await jwtVerify(token, jwks, {
      issuer: GITHUB_OIDC_ISSUER,
      algorithms: ["RS256"],
    });

    const parseResult = githubOidcClaimsSchema.safeParse(result.payload);
    if (!parseResult.success) {
      const claim = parseResult.error.issues[0]?.path[0];
      return forbiddenClaimResponse(
        claim === "aud" ||
          claim === "job_workflow_ref" ||
          claim === "repository"
          ? claim
          : "repository",
        null
      );
    }
    claims = parseResult.data;
  } catch (err) {
    log.warn("[github-oidc-auth] token verification failed", {
      error: err instanceof Error ? err.message : String(err),
    });
    return new Response("Unauthorized", { status: 401 });
  }

  if (!hasExpectedAudience(claims.aud, caller.audience)) {
    return forbiddenClaimResponse("aud", claims.aud);
  }

  if (claims.repository !== GITHUB_OIDC_REPOSITORY) {
    return forbiddenClaimResponse("repository", claims.repository);
  }

  if (!isTrustedWorkflowRef(caller, claims.job_workflow_ref)) {
    return forbiddenClaimResponse("job_workflow_ref", claims.job_workflow_ref);
  }

  return null;
};
