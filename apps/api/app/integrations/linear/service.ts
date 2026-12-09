import { DocumentStatus } from "@repo/api/src/types/document";
import type { LinearIntegration } from "@repo/database";
import { ArtifactSubtype, ArtifactType, withDb } from "@repo/database";
import {
  type CreateIssueInput,
  createIssues,
  createLinearClient,
  type ExtractedTask,
  exchangeCodeForTokens,
  extractTasksWithLLM,
  formatTaskForLinear,
  getTeams,
  getViewer,
  refreshAccessToken,
  revokeToken,
} from "@repo/linear";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import {
  buildIntegrationTokenColumns,
  resolveEncryptedIntegrationToken,
} from "@/lib/integration-encryption";
import type { OrganizationWriteOutcome } from "@/lib/organization-write-receipt";
import {
  type RecordWriteInTransaction,
  writeRecorded,
} from "@/lib/record-write-in-transaction";
import { documentVersionService } from "../../documents/document-version-service";

export type OAuthCallbackResult =
  | { success: true }
  | { success: false; error: string };

export type TokenRefreshResult =
  | { success: true; accessToken: string }
  | { success: false; error: string };

export type IntegrationStatusResult =
  | {
      success: true;
      connected: true;
      organizationName: string;
      defaultTeamId?: string;
      teams: Array<{ id: string; name: string; key: string }>;
    }
  | { success: true; connected: false };

export type ExportResult =
  | {
      success: true;
      issuesCreated: number;
      issues: Array<{
        linearId: string;
        identifier: string;
        url: string;
        title: string;
      }>;
    }
  | { success: false; error: string; status: 400 | 403 | 404 | 500 | 502 };

function calculateTokenExpiration(expiresIn?: number): Date | null {
  return expiresIn ? new Date(Date.now() + expiresIn * 1000) : null;
}

async function ensureValidAccessToken(
  integration: LinearTokenFields,
  organizationId: string,
  logPrefix = "[linear]"
): Promise<TokenRefreshResult> {
  const needsRefresh =
    integration.tokenExpiresAt && integration.tokenExpiresAt < new Date();

  if (!needsRefresh) {
    let accessToken: string | null;
    try {
      accessToken = await resolveEncryptedIntegrationToken(
        integration.accessTokenEncrypted
      );
    } catch (error) {
      log.warn(`${logPrefix} Access token decryption failed`, {
        organizationId,
        error: parseError(error),
      });
      accessToken = null;
    }
    if (!accessToken) {
      return {
        success: false,
        error: "Linear access token is unavailable. Please reconnect Linear.",
      };
    }
    return { success: true, accessToken };
  }

  try {
    const rawRefreshToken = await resolveEncryptedIntegrationToken(
      integration.refreshTokenEncrypted
    );
    if (!rawRefreshToken) {
      log.warn(`${logPrefix} Missing refresh token`, { organizationId });
      return {
        success: false,
        error: "Linear refresh token is unavailable. Please reconnect Linear.",
      };
    }

    const tokens = await refreshAccessToken(rawRefreshToken);

    const tokenColumns = await buildIntegrationTokenColumns(
      tokens.accessToken,
      tokens.refreshToken
    );

    await withDb((db) =>
      db.linearIntegration.update({
        where: { id: integration.id },
        data: {
          ...tokenColumns,
          tokenExpiresAt: calculateTokenExpiration(tokens.expiresIn),
        },
        select: { id: true },
      })
    );

    log.info(`${logPrefix} Refreshed access token`, { organizationId });
    return { success: true, accessToken: tokens.accessToken };
  } catch (error) {
    log.error(`${logPrefix} Failed to refresh token`, {
      organizationId,
      error: parseError(error),
    });
    return {
      success: false,
      error: "Linear token expired. Please reconnect Linear.",
    };
  }
}

export const linearService = {
  /**
   * Complete the OAuth callback by exchanging code for tokens and storing the integration.
   * Called by the connect route after the app receives the OAuth callback.
   *
   * @param redirectUri - Must match the redirect_uri used in OAuth initiation
   */
  async completeOAuthCallback(
    code: string,
    codeVerifier: string,
    redirectUri: string,
    organizationId: string,
    clerkUserId: string
  ): Promise<OAuthCallbackResult> {
    try {
      const tokens = await exchangeCodeForTokens(
        code,
        codeVerifier,
        redirectUri
      );

      const tokenExpiresAt = calculateTokenExpiration(tokens.expiresIn);

      const client = createLinearClient(tokens.accessToken);
      const [linearOrg, tokenColumns] = await Promise.all([
        getViewer(client),
        buildIntegrationTokenColumns(tokens.accessToken, tokens.refreshToken),
      ]);

      if (!linearOrg) {
        return {
          success: false,
          error: "Failed to get Linear organization info",
        };
      }

      await withDb((db) =>
        db.linearIntegration.upsert({
          where: { organizationId },
          create: {
            organizationId,
            ...tokenColumns,
            tokenExpiresAt,
            linearOrgId: linearOrg.id,
            linearOrgName: linearOrg.name,
          },
          update: {
            ...tokenColumns,
            tokenExpiresAt,
            linearOrgId: linearOrg.id,
            linearOrgName: linearOrg.name,
          },
          select: { id: true },
        })
      );

      log.info("[linear] Connected Linear integration", {
        organizationId,
        linearOrgId: linearOrg.id,
        clerkUserId,
      });

      return { success: true };
    } catch (error) {
      log.error("[linear/oauth/callback] Failed to complete OAuth callback", {
        organizationId,
        clerkUserId,
        error: parseError(error),
      });
      return {
        success: false,
        error: "Failed to complete Linear connection",
      };
    }
  },

  async getIntegrationStatus(
    organizationId: string
  ): Promise<IntegrationStatusResult> {
    const integration = await withDb((db) =>
      db.linearIntegration.findUnique({
        where: { organizationId },
        select: {
          ...LINEAR_TOKEN_SELECT,
          linearOrgName: true,
          defaultTeamId: true,
        },
      })
    );

    if (!integration) {
      return { success: true, connected: false };
    }

    const tokenResult = await ensureValidAccessToken(
      integration,
      organizationId,
      "[linear]"
    );

    if (!tokenResult.success) {
      return { success: true, connected: false };
    }

    const client = createLinearClient(tokenResult.accessToken);
    const teams = await getTeams(client);

    return {
      success: true,
      connected: true,
      organizationName: integration.linearOrgName,
      defaultTeamId: integration.defaultTeamId ?? undefined,
      teams,
    };
  },

  async disconnect(
    organizationId: string,
    recordWrite?: RecordWriteInTransaction<OrganizationWriteOutcome>
  ): Promise<void> {
    const integration = await withDb((db) =>
      db.linearIntegration.findUnique({
        where: { organizationId },
        select: { ...LINEAR_TOKEN_SELECT, linearOrgId: true },
      })
    );

    if (!integration) {
      return;
    }

    try {
      const accessToken = await resolveEncryptedIntegrationToken(
        integration.accessTokenEncrypted
      );
      if (accessToken) {
        await revokeToken(accessToken);
      } else {
        log.warn("[linear] No token to revoke during disconnect", {
          organizationId,
        });
      }
    } catch (error) {
      log.warn("[linear] Failed to revoke token during disconnect", {
        organizationId,
        error: parseError(error),
      });
    }

    await writeRecorded(
      recordWrite,
      () =>
        withDb((db) =>
          db.linearIntegration.delete({
            where: { id: integration.id },
          })
        ),
      () => ({ changed: true })
    );

    log.info("[linear] Disconnected Linear integration", {
      organizationId,
      linearOrgId: integration.linearOrgId,
    });
  },

  async exportImplementationPlan(
    documentId: string,
    teamId: string,
    organizationId: string,
    userId: string
  ): Promise<ExportResult> {
    const artifact = await withDb((db) =>
      db.artifact.findFirst({
        where: {
          id: documentId,
          type: ArtifactType.DOCUMENT,
          organizationId,
        },
        select: { subtype: true, status: true },
      })
    );

    if (!artifact) {
      return { success: false, error: "Artifact not found", status: 404 };
    }

    if (artifact.subtype !== ArtifactSubtype.IMPLEMENTATION_PLAN) {
      return {
        success: false,
        error: "Only implementation plans can be exported to Linear",
        status: 400,
      };
    }

    if (artifact.status !== DocumentStatus.Approved) {
      return {
        success: false,
        error: "Only approved implementation plans can be exported to Linear",
        status: 400,
      };
    }

    const latestVersion = await documentVersionService.getLatest(documentId);
    if (!latestVersion?.content) {
      return {
        success: false,
        error: "Artifact has no content to export",
        status: 400,
      };
    }

    const integration = await withDb((db) =>
      db.linearIntegration.findUnique({
        where: { organizationId },
        select: LINEAR_TOKEN_SELECT,
      })
    );

    if (!integration) {
      return {
        success: false,
        error: "Linear is not connected. Please connect Linear in settings.",
        status: 400,
      };
    }

    const tokenResult = await ensureValidAccessToken(
      integration,
      organizationId,
      "[linear/export]"
    );
    if (!tokenResult.success) {
      return { success: false, error: tokenResult.error, status: 502 };
    }

    const client = createLinearClient(tokenResult.accessToken);
    const teams = await getTeams(client);
    const teamExists = teams.some((t) => t.id === teamId);

    if (!teamExists) {
      log.warn("[linear/export] Team not found in workspace", {
        userId,
        organizationId,
        teamId,
      });
      return {
        success: false,
        error: "Team not found in your Linear workspace",
        status: 403,
      };
    }

    let allTasks: ExtractedTask[];
    try {
      allTasks = await extractTasksWithLLM(latestVersion.content);
    } catch (error) {
      log.error("[linear/export] Failed to extract tasks with LLM", {
        userId,
        organizationId,
        documentId,
        error: parseError(error),
      });
      return {
        success: false,
        error: "Failed to extract tasks from implementation plan",
        status: 500,
      };
    }

    const tasks = allTasks.filter((task) => !task.isCompleted);

    if (tasks.length === 0) {
      return {
        success: true,
        issuesCreated: 0,
        issues: [],
      };
    }

    const issueInputs: CreateIssueInput[] = tasks.map((task) => {
      const formatted = formatTaskForLinear(task);
      return {
        teamId,
        title: formatted.title,
        description: formatted.description,
      };
    });

    let createdIssues: Array<{
      id: string;
      identifier: string;
      url: string;
      title: string;
    }>;

    try {
      createdIssues = await createIssues(client, issueInputs);
    } catch (error) {
      log.error("[linear/export] Failed to create Linear issues", {
        userId,
        organizationId,
        documentId,
        error: parseError(error),
      });
      return {
        success: false,
        error: "Failed to communicate with Linear API",
        status: 502,
      };
    }

    await withDb((db) =>
      db.linearSubtask.createMany({
        data: createdIssues.map((issue) => ({
          organizationId,
          documentId,
          linearId: issue.id,
          linearKey: issue.identifier,
          linearUrl: issue.url,
          title: issue.title,
          isCompleted: false,
        })),
      })
    );

    log.info("[linear/export] Exported implementation plan to Linear", {
      userId,
      organizationId,
      documentId,
      teamId,
      issuesCreated: createdIssues.length,
    });

    return {
      success: true,
      issuesCreated: createdIssues.length,
      issues: createdIssues.map((issue) => ({
        linearId: issue.id,
        identifier: issue.identifier,
        url: issue.url,
        title: issue.title,
      })),
    };
  },
};

const LINEAR_TOKEN_SELECT = {
  id: true,
  accessTokenEncrypted: true,
  refreshTokenEncrypted: true,
  tokenExpiresAt: true,
} as const;

type LinearTokenFields = Pick<
  LinearIntegration,
  keyof typeof LINEAR_TOKEN_SELECT
>;
