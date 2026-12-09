"use client";

import type { ProjectWithDetails } from "@repo/api/src/types/project";
import type { Tag } from "@repo/api/src/types/tag";
import type { User } from "@repo/api/src/types/user";
import { useProjects } from "@repo/app/projects/hooks/use-projects";
import { useTags } from "@repo/app/tags/hooks/use-tags";
import { useOrganizationUsers } from "@repo/app/users/hooks/use-users";
import { useMemo } from "react";
import {
  type ActivityDirectory,
  ActivityDirectoryStatus,
} from "./activity-types";

export function useOrgUserDirectory(): ActivityDirectory<User> {
  const query = useOrganizationUsers();
  return useDirectory(query.data, {
    isError: query.isError,
    isPending: query.isPending,
    fetchStatus: query.fetchStatus,
  });
}

export function useProjectDirectory(
  enabled: boolean
): ActivityDirectory<ProjectWithDetails> {
  const query = useProjects(undefined, { enabled });
  return useDirectory(query.data, {
    isError: query.isError,
    isPending: query.isPending,
    fetchStatus: query.fetchStatus,
  });
}

export function useTagDirectory(enabled: boolean): ActivityDirectory<Tag> {
  const query = useTags({ enabled });
  return useDirectory(query.data, {
    isError: query.isError,
    isPending: query.isPending,
    fetchStatus: query.fetchStatus,
  });
}

type DirectoryQueryState = {
  isError: boolean;
  isPending: boolean;
  fetchStatus: string;
};

function useDirectory<TRecord extends { id: string }>(
  records: TRecord[] | undefined,
  state: DirectoryQueryState
): ActivityDirectory<TRecord> {
  const status = classifyDirectory(records, state);
  const byId = useMemo(() => {
    const map = new Map<string, TRecord>();
    for (const record of records ?? []) {
      map.set(record.id, record);
    }
    return map;
  }, [records]);
  return useMemo(
    () => ({ status, find: (id: string) => byId.get(id) ?? null }),
    [status, byId]
  );
}

function classifyDirectory<TRecord>(
  records: TRecord[] | undefined,
  state: DirectoryQueryState
): ActivityDirectoryStatus {
  if (state.isError) {
    return ActivityDirectoryStatus.Unavailable;
  }
  if (records === undefined) {
    return state.isPending && state.fetchStatus !== "idle"
      ? ActivityDirectoryStatus.Pending
      : ActivityDirectoryStatus.Unavailable;
  }
  return records.length > 0
    ? ActivityDirectoryStatus.Ready
    : ActivityDirectoryStatus.Unavailable;
}
