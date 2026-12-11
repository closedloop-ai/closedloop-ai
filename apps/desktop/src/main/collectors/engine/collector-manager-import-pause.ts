export class ImportPauseGate {
  private paused = false;
  private parkedWaiters = 0;
  private gate: { promise: Promise<void>; resolve: () => void } | null = null;

  isPaused(): boolean {
    return this.paused;
  }

  isParked(): boolean {
    return this.parkedWaiters > 0;
  }

  pause(): void {
    this.paused = true;
  }

  resume(): void {
    this.paused = false;
    this.gate?.resolve();
    this.gate = null;
  }

  wait(): Promise<void> {
    if (!this.paused) {
      return Promise.resolve();
    }
    if (!this.gate) {
      let resolve: () => void = () => undefined;
      const promise = new Promise<void>((res) => {
        resolve = res;
      });
      this.gate = { promise, resolve };
    }
    this.parkedWaiters += 1;
    return this.gate.promise.finally(() => {
      this.parkedWaiters -= 1;
    });
  }
}
