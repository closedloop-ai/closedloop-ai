import type {
  MyArtifactsQuery,
  NotificationFilters,
} from "@repo/api/src/types/notification-api";
import type { QueryClient } from "@tanstack/react-query";

export const inboxQueryKeys = {
  all: ["inbox-v2"] as const,
  lists: () => [...inboxQueryKeys.all, "list"] as const,
  list: (filters: NotificationFilters) =>
    [...inboxQueryKeys.lists(), filters] as const,
  unreadCount: () => [...inboxQueryKeys.all, "unread-count"] as const,
  preferences: (projectId?: string) =>
    [...inboxQueryKeys.all, "preferences", projectId ?? null] as const,
  subscription: (artifactId: string) =>
    [...inboxQueryKeys.all, "subscription", artifactId] as const,
  thread: (threadId: string) =>
    [...inboxQueryKeys.all, "thread", threadId] as const,
  myArtifactsAll: () => [...inboxQueryKeys.all, "my-artifacts"] as const,
  myArtifacts: (filters: MyArtifactsFilters) =>
    [...inboxQueryKeys.myArtifactsAll(), filters] as const,
};

export type MyArtifactsFilters = Omit<MyArtifactsQuery, "cursor" | "limit">;

export function invalidateThreadStatusReads(queryClient: QueryClient): void {
  queryClient.invalidateQueries({ queryKey: inboxQueryKeys.lists() });
  queryClient.invalidateQueries({ queryKey: inboxQueryKeys.unreadCount() });
}
