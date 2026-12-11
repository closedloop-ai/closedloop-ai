import { z } from "zod";

const credentialsFileValidator = z.object({
  claudeAiOauth: z.object({
    accessToken: z.string().min(1),
    expiresAt: z.number().finite().positive().optional(),
  }),
});

export type UsageCredentialDeps = {
  env: Record<string, string | undefined>;
  homeDir: string;
  readFileText: (path: string) => string | null;
  joinPath: (...segments: string[]) => string;
  now: () => number;
};

function claudeConfigDir(deps: UsageCredentialDeps): string {
  const override = deps.env.CLAUDE_CONFIG_DIR;
  if (typeof override === "string" && override.trim().length > 0) {
    return override;
  }
  return deps.joinPath(deps.homeDir, ".claude");
}

export function usageCredentialPath(deps: UsageCredentialDeps): string {
  return deps.joinPath(claudeConfigDir(deps), ".credentials.json");
}

export function readUsageAccessToken(deps: UsageCredentialDeps): string | null {
  let raw: string | null = null;
  try {
    raw = deps.readFileText(usageCredentialPath(deps));
  } catch {
    return null;
  }
  if (raw === null || raw.length === 0) {
    return null;
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(raw);
  } catch {
    return null;
  }

  const result = credentialsFileValidator.safeParse(parsedJson);
  if (!result.success) {
    return null;
  }

  const { accessToken, expiresAt } = result.data.claudeAiOauth;
  if (expiresAt !== undefined && expiresAt <= deps.now()) {
    return null;
  }
  return accessToken;
}
