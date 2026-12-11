export const RendererDevServerArg = {
  Prefix: "--closedloop-renderer-url=",
} as const;

export function resolveDevRendererUrl(
  argv: readonly string[],
  options: { isPackaged: boolean }
): string | null {
  if (options.isPackaged) {
    return null;
  }

  const arg = argv.find((value) =>
    value.startsWith(RendererDevServerArg.Prefix)
  );
  if (!arg) {
    return null;
  }

  const rawUrl = arg.slice(RendererDevServerArg.Prefix.length);
  try {
    const parsed = new URL(rawUrl);
    if (isLoopbackHttpUrl(parsed)) {
      return parsed.href;
    }
  } catch {
    return null;
  }

  return null;
}

export function isLoopbackHttpUrl(url: URL): boolean {
  return (
    url.protocol === "http:" &&
    url.username === "" &&
    url.password === "" &&
    (url.hostname === "127.0.0.1" ||
      url.hostname === "localhost" ||
      url.hostname === "[::1]")
  );
}

export function resolveTranscriptAllowedOrigin(
  requestOrigin: string | null
): string | null {
  if (!requestOrigin) {
    return null;
  }
  try {
    const parsed = new URL(requestOrigin);
    if (isLoopbackHttpUrl(parsed)) {
      return parsed.origin;
    }
  } catch {
    return null;
  }
  return null;
}
