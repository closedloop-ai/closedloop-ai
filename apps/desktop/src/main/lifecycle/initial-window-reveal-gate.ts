export const WindowRevealReason = {
  RendererReady: "renderer-ready",
  AppMounted: "app-mounted",
  MountFailOpen: "mount-fail-open",
  MountWaitFailed: "mount-wait-failed",
  UserRequested: "user-requested",
} as const;

export type WindowRevealReason =
  (typeof WindowRevealReason)[keyof typeof WindowRevealReason];

export const WindowShowIntent = {
  UserRequested: "user-requested",
  AppActivated: "app-activated",
} as const;

export type WindowShowIntent =
  (typeof WindowShowIntent)[keyof typeof WindowShowIntent];

export class InitialWindowRevealGate {
  private requested = false;

  private revealed = false;

  private pendingReveal: Promise<void> = Promise.resolve();

  private generation = 0;

  private readonly pendingShows = new Set<() => void>();

  private readonly deps: InitialWindowRevealGateDeps;

  constructor(deps: InitialWindowRevealGateDeps) {
    this.deps = deps;
  }

  requestReveal(): void {
    if (this.requested) {
      return;
    }

    this.requested = true;
    const generation = this.generation;
    this.pendingReveal = this.deps
      .waitForReadiness()
      .then((reason) => {
        if (generation !== this.generation) {
          return;
        }
        this.markRevealed(reason);
      })
      .catch((error: unknown) => {
        if (generation !== this.generation) {
          return;
        }
        this.deps.onReadinessError?.(
          error instanceof Error ? error.message : String(error)
        );
        this.markRevealed(WindowRevealReason.MountWaitFailed);
      });
  }

  requestShow(intent: WindowShowIntent, showNow: () => void): void {
    if (this.revealed) {
      showNow();
      return;
    }

    if (intent === WindowShowIntent.UserRequested) {
      this.requested = true;
      this.markRevealed(WindowRevealReason.UserRequested);
      showNow();
      return;
    }

    this.pendingShows.add(showNow);
    this.requestReveal();
  }

  whenRevealSettled(): Promise<void> {
    return this.pendingReveal;
  }

  reset(): void {
    this.requested = false;
    this.revealed = false;
    this.generation += 1;
    this.pendingReveal = Promise.resolve();
    this.pendingShows.clear();
  }

  private markRevealed(reason: WindowRevealReason): void {
    if (this.revealed) {
      return;
    }

    this.revealed = true;
    this.deps.reveal(reason);
    const shows = [...this.pendingShows];
    this.pendingShows.clear();
    for (const show of shows) {
      show();
    }
  }
}

export type InitialWindowRevealGateDeps = {
  waitForReadiness: () => Promise<WindowRevealReason>;
  reveal: (reason: WindowRevealReason) => void;
  onReadinessError?: (message: string) => void;
};
