"use client";

import { useEffect, useRef, useState } from "react";

export function useHeldMenuOptions<TOption extends { id: string }>(
  options: readonly TOption[]
): TOption[] {
  const [seenIds, setSeenIds] = useState<readonly string[]>(() =>
    options.map((option) => option.id)
  );
  const lastSeenRef = useRef<Map<string, TOption> | null>(null);
  lastSeenRef.current ??= new Map(
    options.map((option) => [option.id, option] as const)
  );
  const lastSeen = lastSeenRef.current;

  useEffect(() => {
    for (const option of options) {
      lastSeen.set(option.id, option);
    }
    setSeenIds((previous) => appendUnseenIds(previous, options));
  }, [options, lastSeen]);

  return holdSeenOptions(seenIds, options, lastSeen);
}

function holdSeenOptions<TOption extends { id: string }>(
  seenIds: readonly string[],
  live: readonly TOption[],
  lastSeen: ReadonlyMap<string, TOption>
): TOption[] {
  const liveById = new Map(live.map((option) => [option.id, option]));
  const seen = new Set(seenIds);
  const held: TOption[] = [];
  for (const id of seenIds) {
    const option = liveById.get(id) ?? lastSeen.get(id);
    if (option) {
      held.push(option);
    }
  }
  held.push(...live.filter((option) => !seen.has(option.id)));
  return held;
}

function appendUnseenIds<TOption extends { id: string }>(
  previous: readonly string[],
  live: readonly TOption[]
): readonly string[] {
  const seen = new Set(previous);
  const arrived = live
    .map((option) => option.id)
    .filter((id) => !seen.has(id));
  return arrived.length === 0 ? previous : [...previous, ...arrived];
}
