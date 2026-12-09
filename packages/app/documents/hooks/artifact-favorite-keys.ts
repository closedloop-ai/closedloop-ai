export const artifactFavoriteKeys = {
  all: ["artifact-favorites"] as const,
  list: () => [...artifactFavoriteKeys.all, "list"] as const,
  toggle: () => [...artifactFavoriteKeys.all, "toggle"] as const,
};
