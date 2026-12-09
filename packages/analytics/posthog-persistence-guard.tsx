"use client";

import { usePostHog } from "@posthog/next";
import type { PostHog } from "posthog-js/react";
import { useRef } from "react";
import {
  ANALYTICS_PERSISTENCE_REPAIRED_EVENT,
  PERSISTED_PERSON_INFO_SITES,
  type PersistedPersonInfoRepair,
} from "./posthog-persistence-repair";

type PersistenceRepairClient = Pick<
  PostHog,
  "get_property" | "register" | "capture"
>;

export function PostHogPersistenceGuard() {
  const posthog = usePostHog();
  const sweptClient = useRef<PersistenceRepairClient | null>(null);

  if (isBrowser && posthog && sweptClient.current !== posthog) {
    sweptClient.current = posthog;
    sweepPersistedPersonInfo(posthog);
  }

  return null;
}

const isBrowser = globalThis.window !== undefined;

function sweepPersistedPersonInfo(posthog: PersistenceRepairClient): void {
  const repairs: PersistedPersonInfoRepair[] = [];
  for (const site of PERSISTED_PERSON_INFO_SITES) {
    const repair = site.repair(posthog.get_property(site.key));
    if (!repair) {
      continue;
    }
    posthog.register({ [site.key]: repair.value });
    repairs.push(repair);
  }
  if (repairs.length === 0) {
    return;
  }
  posthog.capture(
    ANALYTICS_PERSISTENCE_REPAIRED_EVENT,
    {
      repairedKeys: repairs.map((repair) => repair.key),
      droppedFields: describeDroppedFields(repairs),
      redactedFields: describeRedactedFields(repairs),
    },
    { send_instantly: true }
  );
}

function describeDroppedFields(
  repairs: readonly PersistedPersonInfoRepair[]
): string[] {
  return repairs.flatMap((repair) =>
    repair.dropped.map(
      (dropped) => `${repair.key}.${dropped.field}:${dropped.valueType}`
    )
  );
}

function describeRedactedFields(
  repairs: readonly PersistedPersonInfoRepair[]
): string[] {
  return repairs.flatMap((repair) =>
    repair.redacted.map((field) => `${repair.key}.${field}`)
  );
}
