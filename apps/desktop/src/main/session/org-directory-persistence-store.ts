import type { BasicUser } from "@repo/api/src/types/user";
import { createPersistentStore } from "../util/persistent-store.js";
import {
  basicUserSchema,
  type OrgDirectoryPersistence,
} from "./org-directory-cache.js";

type PersistedOrgDirectory = {
  identityKey: string;
  users: BasicUser[];
};

type OrgDirectorySchema = {
  snapshot?: PersistedOrgDirectory;
  [key: string]: PersistedOrgDirectory | undefined;
};

const SNAPSHOT_KEY = "snapshot";

export type OrgDirectoryPersistenceStoreOptions = {
  cwd?: string;
  name?: string;
  onCorruptEntriesDropped?: (info: { kept: number; dropped: number }) => void;
};

export function createOrgDirectoryPersistenceStore(
  options?: OrgDirectoryPersistenceStoreOptions
): OrgDirectoryPersistence {
  const store = createPersistentStore<OrgDirectorySchema>({
    name: options?.name ?? "org-directory-cache",
    cwd: options?.cwd,
  });
  return {
    load() {
      const record = store.get(SNAPSHOT_KEY);
      if (
        !record ||
        typeof record.identityKey !== "string" ||
        !Array.isArray(record.users)
      ) {
        return null;
      }
      const users = record.users.filter(
        (user) => basicUserSchema.safeParse(user).success
      );
      const dropped = record.users.length - users.length;
      if (dropped > 0) {
        try {
          options?.onCorruptEntriesDropped?.({ kept: users.length, dropped });
        } catch {}
      }
      if (users.length === 0) {
        return null;
      }
      return { identityKey: record.identityKey, users };
    },
    save(record) {
      store.set(SNAPSHOT_KEY, record);
    },
    clear() {
      store.delete(SNAPSHOT_KEY);
    },
  };
}
