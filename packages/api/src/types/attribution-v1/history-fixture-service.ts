import { Outcome } from "./constants.ts";
import { HISTORY_REHEARSAL, RecoveryStatus, ReportState } from "./recovery.ts";

type ReportStateValue = (typeof ReportState)[keyof typeof ReportState];
type Lease = { installationId: string; fence: number; expiresAt: number };
type FileProgress = {
  revision: string;
  fence: number;
  fetched: boolean;
  parsed: boolean;
  adopted: boolean;
};

export class HistoryFixtureService {
  private readonly inventory = new Map<string, ReportStateValue>();
  private readonly fileProgress = new Map<string, FileProgress>();
  private readonly provenGaps = new Set<string>();
  private holder: Lease | undefined;
  private lastFence = 0;
  stopped = false;

  report(installationId: string, state: ReportStateValue): void {
    this.inventory.set(installationId, state);
  }

  proveGap(fileRevision: string): void {
    this.provenGaps.add(fileRevision);
  }

  acquire(installationId: string, now: number): Lease | undefined {
    if (
      this.inventory.get(installationId) !== ReportState.Complete ||
      (this.holder && this.holder.expiresAt > now)
    ) {
      return undefined;
    }
    this.lastFence += 1;
    this.holder = {
      installationId,
      fence: this.lastFence,
      expiresAt: now + HISTORY_REHEARSAL.leaseSeconds,
    };
    return this.holder;
  }

  issue(fileRevision: string, lease: Lease, now: number) {
    if (!this.isCurrent(lease, now)) {
      return RecoveryStatus.Stale;
    }
    if (this.stopped) {
      return Outcome.HistoryDeferred;
    }
    if (!this.provenGaps.has(fileRevision)) {
      return RecoveryStatus.Pending;
    }
    if (
      this.fileProgress.has(fileRevision) ||
      this.hasOutstandingFile(lease.fence)
    ) {
      return RecoveryStatus.Pending;
    }
    this.fileProgress.set(fileRevision, {
      revision: fileRevision,
      fence: lease.fence,
      fetched: false,
      parsed: false,
      adopted: false,
    });
    return RecoveryStatus.Eligible;
  }

  fetch(
    fileRevision: string,
    lease: Lease,
    now: number,
    stillAuthorized: boolean
  ): boolean {
    const progress = this.currentGrant(
      fileRevision,
      lease,
      now,
      stillAuthorized
    );
    if (!progress || progress.fetched) {
      return false;
    }
    this.fileProgress.set(fileRevision, { ...progress, fetched: true });
    return true;
  }

  parse(
    fileRevision: string,
    lease: Lease,
    now: number,
    stillAuthorized: boolean
  ): boolean {
    const progress = this.currentGrant(
      fileRevision,
      lease,
      now,
      stillAuthorized
    );
    if (!progress?.fetched || progress.parsed) {
      return false;
    }
    this.fileProgress.set(fileRevision, { ...progress, parsed: true });
    return true;
  }

  adopt(
    fileRevision: string,
    lease: Lease,
    now: number,
    stillAuthorized: boolean
  ): boolean {
    const progress = this.currentGrant(
      fileRevision,
      lease,
      now,
      stillAuthorized
    );
    if (!progress?.parsed || progress.adopted) {
      return false;
    }
    this.fileProgress.set(fileRevision, { ...progress, adopted: true });
    return true;
  }

  progress(fileRevision: string): FileProgress | undefined {
    return this.fileProgress.get(fileRevision);
  }

  private currentGrant(
    fileRevision: string,
    lease: Lease,
    now: number,
    stillAuthorized: boolean
  ): FileProgress | undefined {
    const progress = this.fileProgress.get(fileRevision);
    return stillAuthorized &&
      this.isCurrent(lease, now) &&
      progress?.fence === lease.fence
      ? progress
      : undefined;
  }

  private hasOutstandingFile(fence: number): boolean {
    return [...this.fileProgress.values()].some(
      (file) => file.fence === fence && !file.adopted
    );
  }

  private isCurrent(lease: Lease, now: number): boolean {
    return (
      this.holder?.fence === lease.fence &&
      this.holder.installationId === lease.installationId &&
      now < this.holder.expiresAt
    );
  }
}
