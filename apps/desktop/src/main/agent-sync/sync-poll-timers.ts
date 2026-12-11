export class SyncPollTimers {
  private poll: NodeJS.Timeout | null = null;
  private drain: NodeJS.Timeout | null = null;

  startPoll(intervalMs: number, onTick: () => void): void {
    if (this.poll) {
      return;
    }
    this.poll = setInterval(onTick, intervalMs);
    this.poll.unref();
  }

  stopPoll(): void {
    if (!this.poll) {
      return;
    }
    clearInterval(this.poll);
    this.poll = null;
  }

  get drainScheduled(): boolean {
    return this.drain !== null;
  }

  scheduleDrain(onDrain: () => void): void {
    if (this.drain) {
      return;
    }
    this.drain = setTimeout(() => {
      this.drain = null;
      onDrain();
    }, 0);
    this.drain.unref();
  }

  clearDrain(): void {
    if (!this.drain) {
      return;
    }
    clearTimeout(this.drain);
    this.drain = null;
  }

  clearAll(): void {
    this.stopPoll();
    this.clearDrain();
  }
}
