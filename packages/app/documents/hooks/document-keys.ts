export const documentKeys = {
  all: ["documents"] as const,
  lists: () => [...documentKeys.all, "list"] as const,
  summaries: () => [...documentKeys.all, "summary"] as const,
  list: (filters: Record<string, unknown>) =>
    [...documentKeys.lists(), filters] as const,
  details: () => [...documentKeys.all, "detail"] as const,
  detail: (id: string) => [...documentKeys.details(), id] as const,
  bySlugs: () => [...documentKeys.all, "by-slug"] as const,
  bySlug: (slug: string) => [...documentKeys.all, "by-slug", slug] as const,
  versions: (id: string) => [...documentKeys.detail(id), "versions"] as const,
  version: (id: string, version: number) =>
    [...documentKeys.versions(id), version] as const,
  previewDeployment: (id: string) =>
    [...documentKeys.detail(id), "preview-deployment"] as const,
  related: (id: string) => [...documentKeys.detail(id), "related"] as const,
};
