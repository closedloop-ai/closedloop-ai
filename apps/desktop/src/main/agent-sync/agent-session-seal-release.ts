export class SentinelDeferralRelease {
  private readonly deadlineById = new Map<string, number>();
  private readonly releasedAtPass = new Map<string, number>();

  note(
    ids: readonly string[],
    nextRetryAfterMs: Map<string, number>,
    passSeq: number
  ): string[] {
    const deferredAgain: string[] = [];
    for (const id of ids) {
      const releasedAt = this.releasedAtPass.get(id);
      if (releasedAt !== undefined && passSeq <= releasedAt) {
        nextRetryAfterMs.delete(id);
        continue;
      }
      if (releasedAt !== undefined) {
        this.releasedAtPass.delete(id);
        deferredAgain.push(id);
      }
      const deadline = nextRetryAfterMs.get(id);
      if (deadline !== undefined) {
        this.deadlineById.set(id, deadline);
      }
    }
    return deferredAgain;
  }

  forget(ids: Iterable<string>): void {
    for (const id of ids) {
      this.deadlineById.delete(id);
      this.releasedAtPass.delete(id);
    }
  }

  reset(): void {
    this.deadlineById.clear();
    this.releasedAtPass.clear();
  }

  release(id: string, deps: SealReleaseDeps): boolean {
    const sentinelDeadline = this.deadlineById.get(id);
    if (sentinelDeadline === undefined) {
      return false;
    }
    this.deadlineById.delete(id);
    if (deps.pinnedChunkSessionId === id) {
      return false;
    }
    if (deps.nextRetryAfterMs.get(id) !== sentinelDeadline) {
      return false;
    }
    deps.nextRetryAfterMs.delete(id);
    this.releasedAtPass.set(id, deps.passSeq);
    return true;
  }
}

export type SealReleaseDeps = {
  nextRetryAfterMs: Map<string, number>;
  pinnedChunkSessionId: string | null;
  passSeq: number;
};
