import { DocumentStatus } from "@repo/api/src/types/document";
import type { GoogleIntegration } from "@repo/database";
import { withDb } from "@repo/database";
import {
  exchangeCodeForTokens,
  exportDocAsMarkdown,
  getUserInfo,
  listDocsInFolder,
  refreshAccessToken,
  revokeToken,
} from "@repo/google";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import {
  documentService,
  type RecordCreatedArtifact,
} from "@/app/documents/document-service";
import { projectsService } from "@/app/projects/service";
import { mapWithDbConcurrency } from "@/lib/db-fanout";
import {
  buildIntegrationTokenColumns,
  resolveEncryptedIntegrationToken,
} from "@/lib/integration-encryption";
import type { OrganizationWriteOutcome } from "@/lib/organization-write-receipt";
import {
  type RecordWriteInTransaction,
  writeRecorded,
} from "@/lib/record-write-in-transaction";
import { truncateToUtf8Bytes } from "@/lib/truncate-utf8";

export type OAuthCallbackResult =
  | { success: true }
  | { success: false; error: string };

export type TokenRefreshResult =
  | { success: true; accessToken: string }
  | { success: false; error: string };

export type IntegrationStatusResult =
  | { success: true; connected: false }
  | { success: true; connected: true; email: string | null }
  | { success: false; error: string };

export type ImportDocsResult =
  | {
      success: true;
      importedCount: number;
      totalDocsInFolder: number;
      artifacts: Array<{
        id: string;
        slug: string;
        title: string;
      }>;
      failures: Array<{
        docId: string;
        docTitle: string;
        error: string;
      }>;
    }
  | { success: false; error: string };
export async function ensureValidAccessToken(
  integration: GoogleTokenFields,
  organizationId: string,
  logPrefix = "[google]"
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
        error:
          "Google access token is unavailable. Please reconnect Google Drive.",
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
        error:
          "Google refresh token is unavailable. Please reconnect Google Drive.",
      };
    }

    const tokens = await refreshAccessToken(rawRefreshToken);

    const tokenExpiresAt = tokens.expiresIn
      ? new Date(Date.now() + tokens.expiresIn * 1000)
      : new Date(Date.now() + 3_600_000);

    if (!tokens.expiresIn) {
      log.warn(
        `${logPrefix} No expires_in from Google refresh, using 1h default`,
        {
          organizationId,
        }
      );
    }

    const tokenColumns = await buildIntegrationTokenColumns(
      tokens.accessToken,
      tokens.refreshToken
    );

    await withDb((db) =>
      db.googleIntegration.update({
        where: { organizationId },
        data: {
          ...tokenColumns,
          tokenExpiresAt,
          lastUsedAt: new Date(),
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
      error: "Google token expired. Please reconnect Google Drive.",
    };
  }
}

export const MAX_CONTENT_BYTES = 1024 * 1024;

export function sanitizeErrorForClient(error: unknown): string {
  const errorMsg = String(error);

  if (errorMsg.includes("Permission denied") || errorMsg.includes("403")) {
    return "Unable to access document (permission denied)";
  }
  if (errorMsg.includes("File not found") || errorMsg.includes("404")) {
    return "Document not found";
  }
  if (
    errorMsg.includes("exportSizeLimitExceeded") ||
    errorMsg.includes("10MB")
  ) {
    return "Document exceeds Google Drive export limit (10MB)";
  }
  if (errorMsg.includes("quotaExceeded") || errorMsg.includes("rate limit")) {
    return "Google API quota exceeded, try again later";
  }

  return "Failed to import document";
}

export const googleService = {
  getIntegration(organizationId: string) {
    return withDb((db) =>
      db.googleIntegration.findUnique({
        where: { organizationId },
        select: GOOGLE_TOKEN_SELECT,
      })
    );
  },

  async completeOAuthCallback(
    code: string,
    codeVerifier: string,
    redirectUri: string,
    organizationId: string
  ): Promise<OAuthCallbackResult> {
    try {
      const tokens = await exchangeCodeForTokens(
        code,
        codeVerifier,
        redirectUri
      );

      const tokenExpiresAt = tokens.expiresIn
        ? new Date(Date.now() + tokens.expiresIn * 1000)
        : new Date(Date.now() + 3_600_000);

      if (!tokens.expiresIn) {
        log.warn("[google/oauth] No expires_in from Google, using 1h default", {
          organizationId,
        });
      }

      let googleEmail: string | null = null;
      let googleUserId = "unknown";

      const [userInfoResult, tokenColumns] = await Promise.all([
        getUserInfo(tokens.accessToken).catch((error) => {
          log.warn(
            "[google/oauth] Failed to get user info, continuing without email",
            {
              organizationId,
              error: parseError(error),
            }
          );
          return null;
        }),
        buildIntegrationTokenColumns(tokens.accessToken, tokens.refreshToken),
      ]);

      if (userInfoResult) {
        googleEmail = userInfoResult.email;
        googleUserId = userInfoResult.email;
      }

      await withDb((db) =>
        db.googleIntegration.upsert({
          where: { organizationId },
          create: {
            organizationId,
            googleUserId,
            googleEmail,
            ...tokenColumns,
            tokenExpiresAt,
          },
          update: {
            googleUserId,
            googleEmail,
            ...tokenColumns,
            tokenExpiresAt,
            lastUsedAt: new Date(),
          },
          select: { id: true },
        })
      );

      log.info("[google] Connected Google integration", {
        organizationId,
        googleEmail,
      });

      return { success: true };
    } catch (error) {
      log.error("[google/oauth/callback] Failed to complete OAuth callback", {
        organizationId,
        error: parseError(error),
      });
      return {
        success: false,
        error: "Failed to complete Google Drive connection",
      };
    }
  },

  async getIntegrationStatus(
    organizationId: string
  ): Promise<IntegrationStatusResult> {
    const integration = await withDb((db) =>
      db.googleIntegration.findUnique({
        where: { organizationId },
        select: { googleEmail: true },
      })
    );

    if (!integration) {
      return { success: true, connected: false };
    }

    return {
      success: true,
      connected: true,
      email: integration.googleEmail,
    };
  },

  async disconnect(
    organizationId: string,
    recordWrite?: RecordWriteInTransaction<OrganizationWriteOutcome>
  ): Promise<{ success: true }> {
    const integration = await withDb((db) =>
      db.googleIntegration.findUnique({
        where: { organizationId },
        select: { ...GOOGLE_TOKEN_SELECT, googleEmail: true },
      })
    );

    if (!integration) {
      return { success: true };
    }

    try {
      const accessToken = await resolveEncryptedIntegrationToken(
        integration.accessTokenEncrypted
      );
      if (accessToken) {
        await revokeToken(accessToken);
      } else {
        log.warn("[google] No token to revoke during disconnect", {
          organizationId,
        });
      }
    } catch (error) {
      log.warn("[google] Failed to revoke token during disconnect", {
        organizationId,
        error: parseError(error),
      });
    }

    await writeRecorded(
      recordWrite,
      () =>
        withDb((db) =>
          db.googleIntegration.delete({
            where: { organizationId },
          })
        ),
      () => ({ changed: true })
    );

    log.info("[google] Disconnected Google integration", {
      organizationId,
      googleEmail: integration.googleEmail,
    });

    return { success: true };
  },

  async importDocsFromFolder(
    folderId: string,
    projectId: string,
    organizationId: string,
    userId: string,
    recordCreated?: RecordCreatedArtifact
  ): Promise<ImportDocsResult> {
    const integration = await withDb((db) =>
      db.googleIntegration.findUnique({
        where: { organizationId },
        select: GOOGLE_TOKEN_SELECT,
      })
    );

    if (!integration) {
      return {
        success: false,
        error: "Google Drive is not connected. Please connect in settings.",
      };
    }

    const tokenResult = await ensureValidAccessToken(
      integration,
      organizationId,
      "[google/import]"
    );

    if (!tokenResult.success) {
      return { success: false, error: tokenResult.error };
    }

    const accessToken = tokenResult.accessToken;

    const project = await projectsService.findById(projectId, organizationId);
    if (!project) {
      return {
        success: false,
        error: "Project not found or you don't have access",
      };
    }

    let docs: Array<{ id: string; name: string; mimeType: string }>;
    try {
      docs = await listDocsInFolder(folderId, accessToken);
    } catch (error) {
      log.error("[google/import] Failed to list docs in folder", {
        organizationId,
        folderId,
        error: parseError(error),
      });

      const errorMsg = String(error);
      if (errorMsg.includes("404") || errorMsg.includes("not found")) {
        return { success: false, error: "Folder not found" };
      }
      if (errorMsg.includes("403") || errorMsg.includes("Permission denied")) {
        return {
          success: false,
          error: "Folder not accessible (permission denied)",
        };
      }

      return { success: false, error: "Failed to access Google Drive folder" };
    }

    if (docs.length === 0) {
      log.info("[google/import] No docs found in folder", {
        organizationId,
        folderId,
      });
      return {
        success: true,
        importedCount: 0,
        totalDocsInFolder: 0,
        artifacts: [],
        failures: [],
      };
    }

    const totalDocsInFolder = docs.length;

    if (docs.length > 100) {
      docs = docs.slice(0, 100);
      log.warn("[google/import] Limiting import to 100 docs", {
        organizationId,
        folderId,
        totalDocsInFolder,
      });
    }

    const artifacts: Array<{
      id: string;
      slug: string;
      title: string;
    }> = [];
    const failures: Array<{ docId: string; docTitle: string; error: string }> =
      [];

    await mapWithDbConcurrency(docs, async (doc) => {
      try {
        let markdown: string;
        try {
          markdown = await exportDocAsMarkdown(doc.id, accessToken);
        } catch (error) {
          const errorMsg = sanitizeErrorForClient(error);
          log.error("[google/import] Failed to export doc", {
            organizationId,
            docId: doc.id,
            docTitle: doc.name,
            error: parseError(error),
          });
          failures.push({
            docId: doc.id,
            docTitle: doc.name,
            error: errorMsg,
          });
          return;
        }

        const truncation = truncateToUtf8Bytes(markdown, MAX_CONTENT_BYTES);
        const content = truncation.text;
        if (truncation.truncated) {
          log.warn("[google/import] Truncated doc to 1MB", {
            organizationId,
            docId: doc.id,
            docTitle: doc.name,
            maxBytes: MAX_CONTENT_BYTES,
            originalBytes: truncation.originalByteLength,
            truncatedBytes: truncation.byteLength,
          });
        }

        const artifact = await documentService.create(
          organizationId,
          userId,
          {
            projectId,
            type: "PRD",
            status: DocumentStatus.Draft,
            title: doc.name,
            content,
            fileName: `${doc.name}.md`,
          },
          recordCreated
        );

        if (!artifact) {
          throw new Error("Failed to create artifact (returned null)");
        }

        log.info("[google/import] Imported doc", {
          organizationId,
          docId: doc.id,
          docTitle: doc.name,
          documentId: artifact.id,
        });

        artifacts.push({
          id: artifact.id,
          slug: artifact.slug ?? "",
          title: artifact.title,
        });
      } catch (error) {
        const errorMsg = sanitizeErrorForClient(error);
        log.error("[google/import] Failed to create artifact", {
          organizationId,
          docId: doc.id,
          docTitle: doc.name,
          error: parseError(error),
        });
        failures.push({ docId: doc.id, docTitle: doc.name, error: errorMsg });
      }
    });

    log.info("[google/import] Import complete", {
      organizationId,
      folderId,
      projectId,
      importedCount: artifacts.length,
      failedCount: failures.length,
    });

    return {
      success: true,
      importedCount: artifacts.length,
      totalDocsInFolder,
      artifacts,
      failures,
    };
  },
};

const GOOGLE_TOKEN_SELECT = {
  accessTokenEncrypted: true,
  refreshTokenEncrypted: true,
  tokenExpiresAt: true,
} as const;

type GoogleTokenFields = Pick<
  GoogleIntegration,
  keyof typeof GOOGLE_TOKEN_SELECT
>;
