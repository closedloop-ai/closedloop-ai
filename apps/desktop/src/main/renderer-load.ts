export type RendererLoadLogger = {
  warn: (tag: string, message: string) => void;
  error: (tag: string, message: string) => void;
};

export type RendererLoadDeps = {
  devRendererUrl: string | null;
  bundledRendererUrl: string;
  loadUrl: (url: string) => Promise<unknown>;
  allowRendererUrl: (url: string) => void;
  registerAppProtocol: () => void;
  log: RendererLoadLogger;
};

export type RendererLoadOutcome = "dev" | "bundled" | "failed";

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function loadRendererContent(
  deps: RendererLoadDeps
): Promise<RendererLoadOutcome> {
  deps.registerAppProtocol();

  if (deps.devRendererUrl) {
    deps.allowRendererUrl(deps.devRendererUrl);
    try {
      await deps.loadUrl(deps.devRendererUrl);
      return "dev";
    } catch (error) {
      deps.log.warn(
        "renderer-load",
        `Dev renderer load failed (${deps.devRendererUrl}); falling back to bundled renderer: ${describeError(error)}`
      );
    }
  }

  deps.allowRendererUrl(deps.bundledRendererUrl);
  try {
    await deps.loadUrl(deps.bundledRendererUrl);
    return "bundled";
  } catch (error) {
    deps.log.error(
      "renderer-load",
      `Bundled renderer load failed (${deps.bundledRendererUrl}): ${describeError(error)}`
    );
    return "failed";
  }
}
