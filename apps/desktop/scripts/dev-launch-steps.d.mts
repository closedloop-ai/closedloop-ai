export const REUSE_BUILD_ARG: "--reuse-build";

export function devLaunchBuildSteps(argv: readonly string[]): {
  beforeServer: string[];
  afterServer: string[];
};

export const RENDERER_PORT_ENV: "DESKTOP_RENDERER_PORT";

export function rendererServerPort(env: NodeJS.ProcessEnv): {
  port: number;
  strictPort: boolean;
};

export const RENDERER_PORT_HANDOFF: "vibe-renderer-port-handoff";

export function listenRendererServer(
  server: { listen: () => Promise<unknown> },
  pin: { port: number; strictPort: boolean }
): Promise<void>;

export function claimRendererPort(
  port: number,
  options?: { timeoutMs?: number; retryMs?: number }
): Promise<void>;
