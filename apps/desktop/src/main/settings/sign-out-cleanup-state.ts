import {
  createPersistentStore,
  type PersistentStore,
} from "../util/persistent-store.js";

type SignOutCleanupState = {
  pending?: boolean;
  loops?: unknown;
};

export class SignOutCleanupStateStore {
  private readonly store: PersistentStore<SignOutCleanupState>;

  constructor(options?: { cwd?: string; name?: string }) {
    this.store = createPersistentStore<SignOutCleanupState>({
      cwd: options?.cwd,
      name: options?.name ?? "desktop-sign-out-cleanup",
    });
  }

  isPending(): boolean {
    return this.store.get("pending") === true;
  }

  markPending(): void {
    this.store.set("pending", true);
  }

  clear(): void {
    this.store.delete("pending");
    this.store.delete("loops");
  }
}
