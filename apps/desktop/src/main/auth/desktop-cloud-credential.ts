export type DesktopCloudCredential = {
  token: string;
};

export type DesktopCloudCredentialSources = {
  getAccessToken?: () => Promise<string | null>;
};

export async function resolveDesktopCloudCredential(
  sources: DesktopCloudCredentialSources,
  onAccessTokenError?: (error: unknown) => void
): Promise<DesktopCloudCredential | null> {
  if (!sources.getAccessToken) {
    return null;
  }
  let sessionToken: string | null = null;
  try {
    sessionToken = await sources.getAccessToken();
  } catch (error) {
    onAccessTokenError?.(error);
    sessionToken = null;
  }
  return sessionToken ? { token: sessionToken } : null;
}
