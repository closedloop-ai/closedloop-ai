export type ManagedOnboardingRunToken = {
  readonly id: number;
};

export class ManagedOnboardingRunTracker {
  private currentRunId = 0;

  begin(): ManagedOnboardingRunToken {
    this.currentRunId += 1;
    return { id: this.currentRunId };
  }

  cancel(): void {
    this.currentRunId += 1;
  }

  isCurrent(token: ManagedOnboardingRunToken): boolean {
    return token.id === this.currentRunId;
  }

  isCancelled(
    token: ManagedOnboardingRunToken,
    externallyCancelled = false
  ): boolean {
    return externallyCancelled || !this.isCurrent(token);
  }
}
