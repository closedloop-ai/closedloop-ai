export const RendererReadyPhase = {
  Shell: "shell",
  Mounted: "mounted",
  NavigationReady: "navigation-ready",
} as const;

export type RendererReadyPhase =
  (typeof RendererReadyPhase)[keyof typeof RendererReadyPhase];

export function toRendererReadyPhase(value: unknown): RendererReadyPhase {
  if (value === RendererReadyPhase.Mounted) {
    return RendererReadyPhase.Mounted;
  }
  if (value === RendererReadyPhase.NavigationReady) {
    return RendererReadyPhase.NavigationReady;
  }
  return RendererReadyPhase.Shell;
}
