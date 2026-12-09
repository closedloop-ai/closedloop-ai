import "server-only";
import { LinearClient } from "@linear/sdk";
import { redactSecrets } from "@repo/lib/security/redact-secrets";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { z } from "zod";
import { keys } from "./keys";

// biome-ignore lint/performance/noBarrelFile: package public API
export {
  type ExtractedTask,
  extractTasksWithLLM,
  formatTaskForLinear,
  TASK_EXTRACTION_TIMEOUT_MS,
} from "./task-extractor";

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
  if (!(config.LINEAR_CLIENT_ID && config.LINEAR_CLIENT_SECRET)) {
    throw new Error(
      "Linear integration not configured. Set LINEAR_CLIENT_ID and LINEAR_CLIENT_SECRET."
    );
  }
  return {
    clientId: config.LINEAR_CLIENT_ID,
    clientSecret: config.LINEAR_CLIENT_SECRET,
  };
}

export type LinearTokens = {
  accessToken: string;
  refreshToken?: string;
  expiresIn?: number;
  tokenType: string;
  scope: string[];
};

export type LinearTeam = {
  id: string;
  name: string;
  key: string;
};

export type LinearOrg = {
  id: string;
  name: string;
};

export type CreateIssueInput = {
  teamId: string;
  title: string;
  description?: string;
  priority?: number;
};

export type CreatedIssue = {
  id: string;
  identifier: string;
  url: string;
  title: string;
};

const LINEAR_TOKEN_URL = "https://api.linear.app/oauth/token";
const LINEAR_REVOKE_URL = "https://api.linear.app/oauth/revoke";

const CREDENTIAL_MARKER = "[REDACTED]";

const CREDENTIAL_KEY_VALUE_PATTERN =
  /\b(client_secret|access_token|refresh_token|code_verifier)(["']?\s*[=:]\s*["']?)([^"'&\s,}]+)/gi;

const AUTHORIZATION_CODE_PARAM_PATTERN = /\bcode=([^"'&\s,}]+)/gi;

const MIN_KNOWN_CREDENTIAL_CHARS = 8;

function redactTokensFromError(
  errorText: string,
  knownCredentials: readonly (string | undefined)[] = []
): string {
  let out = redactSecrets(errorText);
  CREDENTIAL_KEY_VALUE_PATTERN.lastIndex = 0;
  out = out.replace(
    CREDENTIAL_KEY_VALUE_PATTERN,
    (_match, key: string, separator: string) =>
      `${key}${separator}${CREDENTIAL_MARKER}`
  );
  AUTHORIZATION_CODE_PARAM_PATTERN.lastIndex = 0;
  out = out.replace(
    AUTHORIZATION_CODE_PARAM_PATTERN,
    `code=${CREDENTIAL_MARKER}`
  );
  for (const credential of knownCredentials) {
    if (credential && credential.length >= MIN_KNOWN_CREDENTIAL_CHARS) {
      out = out.replaceAll(credential, CREDENTIAL_MARKER);
    }
  }
  return out;
}

function sanitizedOAuthError(
  error: unknown,
  knownCredentials: readonly (string | undefined)[]
): Error {
  return new Error(redactTokensFromError(parseError(error), knownCredentials));
}

const linearTokenResponseSchema = z.object({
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
): Promise<LinearTokens> {
  const { clientId, clientSecret } = getRequiredCredentials();
  const exchangeCredentials = [clientSecret, code, codeVerifier] as const;

  try {
    const response = await fetch(LINEAR_TOKEN_URL, {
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
      log.error("[linear/oauth] Token exchange failed", {
        status: response.status,
        error: redactTokensFromError(errorText, exchangeCredentials),
      });
      throw new Error(`Token exchange failed: ${response.status}`);
    }

    const json = await response.json();
    const data = linearTokenResponseSchema.parse(json);

    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresIn: data.expires_in,
      tokenType: data.token_type,
      scope: data.scope?.split(",") ?? [],
    };
  } catch (error) {
    const sanitized = sanitizedOAuthError(error, exchangeCredentials);
    log.error("[linear/oauth] Token exchange error", {
      error: sanitized.message,
    });
    throw sanitized;
  }
}

export async function refreshAccessToken(
  refreshToken: string
): Promise<LinearTokens> {
  const { clientId, clientSecret } = getRequiredCredentials();
  const refreshCredentials = [clientSecret, refreshToken] as const;

  try {
    const response = await fetch(LINEAR_TOKEN_URL, {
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
      log.error("[linear/oauth] Token refresh failed", {
        status: response.status,
        error: redactTokensFromError(errorText, refreshCredentials),
      });
      throw new Error(`Token refresh failed: ${response.status}`);
    }

    const json = await response.json();
    const data = linearTokenResponseSchema.parse(json);

    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresIn: data.expires_in,
      tokenType: data.token_type,
      scope: data.scope?.split(",") ?? [],
    };
  } catch (error) {
    const sanitized = sanitizedOAuthError(error, refreshCredentials);
    log.error("[linear/oauth] Token refresh error", {
      error: sanitized.message,
    });
    throw sanitized;
  }
}

export async function revokeToken(accessToken: string): Promise<void> {
  try {
    const response = await fetch(LINEAR_REVOKE_URL, {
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
      log.warn("[linear/oauth] Token revocation failed (continuing anyway)", {
        status: response.status,
        error: redactTokensFromError(errorText, [accessToken]),
      });
    }
  } catch (error) {
    log.warn("[linear/oauth] Token revocation error (continuing anyway)", {
      error: redactTokensFromError(parseError(error), [accessToken]),
    });
  }
}

export function createLinearClient(accessToken: string): LinearClient {
  return new LinearClient({ accessToken });
}

export async function getViewer(
  client: LinearClient
): Promise<LinearOrg | null> {
  try {
    const viewer = await client.viewer;
    const org = await viewer.organization;
    return {
      id: org.id,
      name: org.name,
    };
  } catch (error) {
    log.error("[linear/api] Failed to get viewer", {
      error: parseError(error),
    });
    return null;
  }
}

export async function getTeams(client: LinearClient): Promise<LinearTeam[]> {
  try {
    const teams = await client.teams();
    return teams.nodes.map((team) => ({
      id: team.id,
      name: team.name,
      key: team.key,
    }));
  } catch (error) {
    log.error("[linear/api] Failed to get teams", {
      error: parseError(error),
    });
    return [];
  }
}

export async function createIssue(
  client: LinearClient,
  input: CreateIssueInput
): Promise<CreatedIssue> {
  try {
    const payload = await client.createIssue({
      teamId: input.teamId,
      title: input.title,
      description: input.description,
      priority: input.priority,
    });

    const issue = await payload.issue;

    if (!issue) {
      throw new Error("Failed to create issue");
    }

    return {
      id: issue.id,
      identifier: issue.identifier,
      url: issue.url,
      title: issue.title,
    };
  } catch (error) {
    log.error("[linear/api] Create issue error", {
      title: input.title,
      error: parseError(error),
    });
    throw error;
  }
}

export async function createIssues(
  client: LinearClient,
  inputs: CreateIssueInput[]
): Promise<CreatedIssue[]> {
  const results: CreatedIssue[] = [];

  for (const input of inputs) {
    try {
      const issue = await createIssue(client, input);
      results.push(issue);
      log.info("[linear/api] Created issue", {
        identifier: issue.identifier,
        title: issue.title,
      });
    } catch (error) {
      log.error("[linear/api] Failed to create issue", {
        title: input.title,
        error: parseError(error),
      });
      throw error;
    }
  }

  return results;
}
