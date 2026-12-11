import "server-only";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { google } from "googleapis";
import { z } from "zod";
import { keys } from "./keys";

let _config: ReturnType<typeof keys> | null = null;
function getConfig() {
  if (!_config) {
    _config = keys();
  }
  return _config;
}

function getRequiredCredentials(): {
  clientId: string;
  clientSecret: string;
} {
  const config = getConfig();
  if (!(config.GOOGLE_CLIENT_ID && config.GOOGLE_CLIENT_SECRET)) {
    throw new Error(
      "Google integration not configured. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET."
    );
  }
  return {
    clientId: config.GOOGLE_CLIENT_ID,
    clientSecret: config.GOOGLE_CLIENT_SECRET,
  };
}

export type GoogleTokens = {
  accessToken: string;
  refreshToken?: string;
  expiresIn?: number;
  tokenType: string;
  scope: string[];
};

export type GoogleDriveFile = {
  id: string;
  name: string;
  mimeType: string;
};

export type GoogleUserInfo = {
  email: string;
  name?: string;
  picture?: string;
};

const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const GOOGLE_USERINFO_URL = "https://www.googleapis.com/oauth2/v2/userinfo";
export const GOOGLE_DOCS_MIME_TYPE = "application/vnd.google-apps.document";

function redactTokensFromError(errorText: string): string {
  return errorText.replace(/[a-zA-Z0-9_-]{40,}/g, "[REDACTED]");
}

const googleTokenResponseSchema = z.object({
  access_token: z.string(),
  refresh_token: z.string().optional(),
  expires_in: z.number().optional(),
  token_type: z.string(),
  scope: z.string().optional(),
});

export async function exchangeCodeForTokens(
  code: string,
  codeVerifier: string,
  redirectUri: string
): Promise<GoogleTokens> {
  const { clientId, clientSecret } = getRequiredCredentials();

  try {
    const response = await fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        code,
        code_verifier: codeVerifier,
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      log.error("[google/oauth] Token exchange failed", {
        status: response.status,
        error: redactTokensFromError(errorText),
      });
      throw new Error(`Token exchange failed: ${response.status}`);
    }

    const json = await response.json();
    const data = googleTokenResponseSchema.parse(json);

    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresIn: data.expires_in,
      tokenType: data.token_type,
      scope: data.scope?.split(" ") ?? [],
    };
  } catch (error) {
    log.error("[google/oauth] Token exchange error", {
      error: parseError(error),
    });
    throw error;
  }
}

export async function refreshAccessToken(
  refreshToken: string
): Promise<GoogleTokens> {
  const { clientId, clientSecret } = getRequiredCredentials();

  try {
    const response = await fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      log.error("[google/oauth] Token refresh failed", {
        status: response.status,
        error: redactTokensFromError(errorText),
      });
      throw new Error(`Token refresh failed: ${response.status}`);
    }

    const json = await response.json();
    const data = googleTokenResponseSchema.parse(json);

    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresIn: data.expires_in,
      tokenType: data.token_type,
      scope: data.scope?.split(" ") ?? [],
    };
  } catch (error) {
    log.error("[google/oauth] Token refresh error", {
      error: parseError(error),
    });
    throw error;
  }
}

export async function revokeToken(accessToken: string): Promise<void> {
  try {
    const response = await fetch(GOOGLE_REVOKE_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        token: accessToken,
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      log.warn("[google/oauth] Token revocation failed (continuing anyway)", {
        status: response.status,
        error: errorText,
      });
    }
  } catch (error) {
    log.warn("[google/oauth] Token revocation error (continuing anyway)", {
      error: parseError(error),
    });
  }
}

export async function listDocsInFolder(
  folderId: string,
  accessToken: string
): Promise<GoogleDriveFile[]> {
  try {
    const drive = google.drive({ version: "v3", auth: accessToken });

    const response = await drive.files.list({
      q: `'${folderId}' in parents and mimeType='${GOOGLE_DOCS_MIME_TYPE}' and trashed=false`,
      pageSize: 100,
      fields: "files(id, name, mimeType)",
    });

    const files = response.data.files || [];
    return files.map((file) => ({
      id: file.id!,
      name: file.name!,
      mimeType: file.mimeType!,
    }));
  } catch (error) {
    log.error("[google/drive] Failed to list docs in folder", {
      folderId,
      error: parseError(error),
    });
    throw error;
  }
}

export async function exportDocAsMarkdown(
  docId: string,
  accessToken: string
): Promise<string> {
  try {
    const drive = google.drive({ version: "v3", auth: accessToken });

    const response = await drive.files.export(
      {
        fileId: docId,
        mimeType: "text/markdown",
      },
      {
        responseType: "text",
      }
    );

    return response.data as string;
  } catch (error) {
    log.error("[google/drive] Failed to export doc as markdown", {
      docId,
      error: parseError(error),
    });
    throw error;
  }
}

export async function getDocName(
  docId: string,
  accessToken: string
): Promise<string | null> {
  try {
    const drive = google.drive({ version: "v3", auth: accessToken });

    const response = await drive.files.get({
      fileId: docId,
      fields: "name",
    });

    return response.data.name ?? null;
  } catch (error) {
    log.error("[google/drive] Failed to get doc name", {
      docId,
      error: parseError(error),
    });
    return null;
  }
}

export async function getUserInfo(
  accessToken: string
): Promise<GoogleUserInfo> {
  try {
    const response = await fetch(GOOGLE_USERINFO_URL, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });

    if (!response.ok) {
      const errorText = await response.text();
      log.error("[google/userinfo] Failed to get user info", {
        status: response.status,
        error: redactTokensFromError(errorText),
      });
      throw new Error(`Failed to get user info: ${response.status}`);
    }

    const data = await response.json();
    return {
      email: data.email,
      name: data.name,
      picture: data.picture,
    };
  } catch (error) {
    log.error("[google/userinfo] Get user info error", {
      error: parseError(error),
    });
    throw error;
  }
}
