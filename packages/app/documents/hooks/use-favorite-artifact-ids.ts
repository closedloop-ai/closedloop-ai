"use client";

import type { Artifact } from "@repo/api/src/types/artifact";
import { useMutationState } from "@tanstack/react-query";
import { useMemo } from "react";
import { z } from "zod";
import { artifactFavoriteKeys } from "./artifact-favorite-keys";

export type FavoriteArtifactIds = {
  favoriteIds: ReadonlySet<string>;
  isUnavailable: boolean;
};

export function useFavoriteArtifactIds(read: {
  data: Artifact[] | undefined;
  isError: boolean;
  isPending: boolean;
}): FavoriteArtifactIds {
  const list = Array.isArray(read.data) ? read.data : undefined;
  const favoriteIds = useMemo(
    () => new Set((list ?? []).map((artifact) => artifact.id)),
    [list]
  );
  return {
    favoriteIds,
    isUnavailable: read.isPending || read.isError || list === undefined,
  };
}

export function usePendingFavoriteArtifactIds(): ReadonlySet<string> {
  const pending = useMutationState({
    filters: { mutationKey: artifactFavoriteKeys.toggle(), status: "pending" },
    select: (mutation) =>
      favoriteToggleVariablesSchema.safeParse(mutation.state.variables).data
        ?.artifactId,
  });
  const key = pending
    .filter((id) => id !== undefined)
    .join(PENDING_ID_SEPARATOR);
  return useMemo(
    () => new Set(key ? key.split(PENDING_ID_SEPARATOR) : []),
    [key]
  );
}

const PENDING_ID_SEPARATOR = "\n";

const favoriteToggleVariablesSchema = z.object({ artifactId: z.string() });
