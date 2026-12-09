import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import {
  SettingsLocalDeviceReason,
  SettingsLocalDeviceStatus,
  type SettingsLocalSyncPolicyProjection,
  settingsLocalSyncPolicyError,
} from "@repo/api/src/types/settings-host-capabilities";
import type { DashboardDateRange } from "@repo/app/insights/lib/dashboard-range";
import { getStableUtcDateWindowForRange } from "@repo/app/shared/lib/format-utils";
import { useSettingsHostAdapter } from "@repo/app/shared/settings-host/provider";
import type { SettingsLocalSyncPolicyCapability } from "@repo/app/shared/settings-host/settings-host-adapter";
import { useEffect, useState } from "react";
import {
  LOCAL_SESSION_SOURCE_STATUSES,
  type LocalSessionSourceStatus,
} from "../../../shared/local-session-source-status";

/**
 * ISS-15114: the cloud-backed personal view settled on zero for the selected
 * range, this device's sync level is explicitly Off, and this Mac holds the
 * signed-in user's own sessions inside that range. `null` while the policy or
 * the local count has not answered; `false` whenever any fact is absent, so a
 * failed read falls back to the page's existing verdict.
 *
 * The local count matches `user_id` exactly, so another account's sessions and
 * unowned rows on this Mac never count. It waits for the local store to report
 * ready: before that the store answers a successful zero (ISS-6002), which
 * would settle this verdict on the wrong answer.
 */
export function useSyncOffHidesLocalSessions({
  enabled,
  dateRange,
  userId,
  localStatus,
}: {
  /** Cloud mode, Me scope, a bounded range, and a settled window zero. */
  enabled: boolean;
  dateRange: DashboardDateRange;
  userId: string | null;
  localStatus: LocalSessionSourceStatus;
}): boolean | null {
  const { localSyncPolicy } = useSettingsHostAdapter();
  const policyEnabled = enabled && localSyncPolicy !== undefined;
  const policy = useSyncPolicyRead(policyEnabled, localSyncPolicy);
  const explicitOff = policy !== undefined && isExplicitSyncOff(policy);
  const { startDate, endDate } = getStableUtcDateWindowForRange(dateRange);
  const ownLocalSessions = useOwnLocalSessionCount({
    enabled:
      explicitOff &&
      userId !== null &&
      localStatus === LOCAL_SESSION_SOURCE_STATUSES.ready,
    userId,
    startDate,
    endDate,
  });

  if (!policyEnabled) {
    return false;
  }
  if (policy === undefined) {
    return null;
  }
  if (
    !explicitOff ||
    userId === null ||
    localStatus === LOCAL_SESSION_SOURCE_STATUSES.unavailable
  ) {
    return false;
  }
  return ownLocalSessions === undefined ? null : ownLocalSessions > 0;
}

/**
 * Re-read on every route change: the Settings modal opens over this page
 * without unmounting it, and the policy has no change event, so a level changed
 * there would otherwise leave this verdict describing the old one. The last
 * answer stays in hand during a re-read so the page does not drop to loading.
 */
function useSyncPolicyRead(
  enabled: boolean,
  capability: SettingsLocalSyncPolicyCapability | undefined
): SettingsLocalSyncPolicyProjection | undefined {
  const [projection, setProjection] = useState<
    SettingsLocalSyncPolicyProjection | undefined
  >();
  useEffect(() => {
    if (!(enabled && capability)) {
      setProjection(undefined);
      return;
    }
    let latest = 0;
    const issue = () => {
      latest += 1;
      const call = latest;
      const settle = (next: SettingsLocalSyncPolicyProjection) => {
        if (call === latest) {
          setProjection(next);
        }
      };
      // A failed read is no evidence of Off; the page keeps its own verdict.
      capability.read().then(settle, () => settle(UNREADABLE_POLICY));
    };
    issue();
    globalThis.addEventListener("hashchange", issue);
    return () => {
      latest += 1;
      globalThis.removeEventListener("hashchange", issue);
    };
  }, [enabled, capability]);
  return enabled ? projection : undefined;
}

function useOwnLocalSessionCount({
  enabled,
  userId,
  startDate,
  endDate,
}: {
  enabled: boolean;
  userId: string | null;
  startDate: string | undefined;
  endDate: string | undefined;
}): number | undefined {
  const [answer, setAnswer] = useState<{ key: string; total: number }>();
  const key = `${userId}:${startDate}:${endDate}`;
  useEffect(() => {
    if (!(enabled && userId)) {
      return;
    }
    let latest = 0;
    const issue = () => {
      latest += 1;
      const call = latest;
      const settle = (total: number) => {
        if (call === latest) {
          setAnswer({ key, total });
        }
      };
      // A failed count proves nothing is hidden; report none.
      window.desktopApi.agentSessionsApi
        .list({ countOnly: true, limit: 1, userId, startDate, endDate })
        .then(
          (response) => settle(response.total),
          () => settle(0)
        );
    };
    issue();
    // A session imported or collected after the first count must be able to
    // turn a zero into the Off state.
    const unsubscribe = window.desktopApi.onDbChanged?.(issue);
    return () => {
      latest += 1;
      unsubscribe?.();
    };
  }, [enabled, key, userId, startDate, endDate]);
  return enabled && answer?.key === key ? answer.total : undefined;
}

function isExplicitSyncOff(projection: SettingsLocalSyncPolicyProjection) {
  return (
    projection.status === SettingsLocalDeviceStatus.Ready &&
    projection.recorded &&
    projection.level === DataSyncLevel.Off
  );
}

const UNREADABLE_POLICY = settingsLocalSyncPolicyError(
  SettingsLocalDeviceReason.ReadFailed
);
