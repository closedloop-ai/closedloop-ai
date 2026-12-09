import type { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { toDataSyncLevel } from "@repo/api/src/types/data-sync-level";
import type { SettingsLocalSyncPolicyProjection } from "@repo/api/src/types/settings-host-capabilities";
import {
  SettingsLocalDeviceReason,
  SettingsLocalDeviceStatus,
  settingsLocalDeviceError,
  settingsLocalDeviceReady,
  settingsLocalDeviceUnavailable,
  settingsLocalSyncPolicyError,
  settingsLocalSyncPolicyReady,
  settingsLocalSyncPolicyUnavailable,
} from "@repo/api/src/types/settings-host-capabilities";
import { SettingsPanelHost } from "@repo/api/src/types/settings-panel";
import type {
  SettingsHostAdapter,
  SettingsLocalSyncPolicyCapability,
} from "@repo/app/shared/settings-host/settings-host-adapter";
import { z } from "zod";
import { parseSettingsLocalDeviceSnapshot } from "../../shared/settings-local-device-contract";
import { hasRecordedSyncConsent } from "../../shared/sync-consent";
import { CloudStatusKind } from "../hooks/use-cloud-status";
import {
  readRuntimeStatus,
  subscribeRuntimeStatus,
} from "../hooks/use-runtime-status-poll";
import { parseSyncConsentRecord } from "../shared/sync-consent-record-boundary";

type SettingsLocalDeviceBridge = {
  getSettingsLocalDevice?: () => Promise<unknown>;
  getDataSyncLevel?: () => Promise<unknown>;
  setDataSyncLevel?: (level: DataSyncLevel) => Promise<unknown>;
  getSyncConsentRecord?: () => Promise<unknown>;
  recordSyncConsent?: (payload: {
    level: DataSyncLevel;
    organizationId: string | null;
  }) => Promise<unknown>;
};

const UNREADABLE = Symbol("settings-local-device-unreadable");

export function createDesktopSettingsHostAdapter(
  bridge: SettingsLocalDeviceBridge | undefined,
  organizationId: string | null = null,
  refreshSyncConsentRecord?: () => void
): SettingsHostAdapter {
  return {
    host: SettingsPanelHost.Desktop,
    subscribeLocalDevice: subscribeToLocalDeviceTarget,
    localSyncPolicy: createLocalSyncPolicyCapability(
      bridge,
      organizationId,
      refreshSyncConsentRecord
    ),
    readLocalDevice: async () => {
      const readLocalDevice = bridge?.getSettingsLocalDevice;
      if (typeof readLocalDevice !== "function") {
        return settingsLocalDeviceUnavailable(
          SettingsLocalDeviceReason.BridgeUnavailable
        );
      }
      const raw = await readLocalDevice().catch(() => UNREADABLE);
      if (raw === UNREADABLE) {
        return settingsLocalDeviceError(SettingsLocalDeviceReason.ReadFailed);
      }
      const snapshot = parseSettingsLocalDeviceSnapshot(raw);
      if (!snapshot) {
        return settingsLocalDeviceError(
          SettingsLocalDeviceReason.MalformedPayload
        );
      }
      return settingsLocalDeviceReady(snapshot);
    },
  };
}

const onlineTargetStatus = z.object({
  state: z.literal(CloudStatusKind.Online),
  targetId: z.string().min(1),
});

function subscribeToLocalDeviceTarget(
  refresh: () => Promise<boolean>
): () => void {
  let refreshedTargetId: string | undefined;
  let pending: { targetId: string } | undefined;
  return subscribeRuntimeStatus((status) => {
    const target = onlineTargetStatus.safeParse(
      readRuntimeStatus(status).cloudStatus
    ).data;
    if (
      !target ||
      target.targetId === refreshedTargetId ||
      target.targetId === pending?.targetId
    ) {
      return;
    }
    const request = target;
    pending = request;
    const settle = (applied: boolean) => {
      if (pending === request) {
        pending = undefined;
        if (applied) {
          refreshedTargetId = request.targetId;
        }
      }
    };
    refresh().then(settle, () => settle(false));
  });
}

function createLocalSyncPolicyCapability(
  bridge: SettingsLocalDeviceBridge | undefined,
  organizationId: string | null,
  refreshSyncConsentRecord?: () => void
): SettingsLocalSyncPolicyCapability {
  return {
    read: () => {
      const readLevel = bridge?.getDataSyncLevel;
      const readRecord = bridge?.getSyncConsentRecord;
      if (typeof readLevel !== "function" || typeof readRecord !== "function") {
        return Promise.resolve(
          settingsLocalSyncPolicyUnavailable(
            SettingsLocalDeviceReason.BridgeUnavailable
          )
        );
      }
      return settleSyncPolicyRead(readLevel(), readRecord(), organizationId);
    },
    write: (level: DataSyncLevel) => {
      const writeConsent = bridge?.recordSyncConsent;
      if (typeof writeConsent !== "function") {
        return Promise.resolve(
          settingsLocalSyncPolicyUnavailable(
            SettingsLocalDeviceReason.BridgeUnavailable
          )
        );
      }
      return settleSyncPolicyWrite(
        writeConsent({ level, organizationId })
      ).then((projection) => {
        if (projection.status === SettingsLocalDeviceStatus.Ready) {
          refreshSyncConsentRecord?.();
        }
        return projection;
      });
    },
  };
}

async function settleSyncPolicyRead(
  pendingLevel: Promise<unknown>,
  pendingRecord: Promise<unknown>,
  organizationId: string | null
): Promise<SettingsLocalSyncPolicyProjection> {
  const rawLevel = await pendingLevel.catch(() => UNREADABLE);
  const rawRecord = await pendingRecord.catch(() => UNREADABLE);
  if (rawLevel === UNREADABLE || rawRecord === UNREADABLE) {
    return settingsLocalSyncPolicyError(SettingsLocalDeviceReason.ReadFailed);
  }
  const level = parseSyncPolicyLevel(rawLevel);
  const record = parseSyncConsentRecord(rawRecord);
  if (level === undefined || record === null) {
    return settingsLocalSyncPolicyError(
      SettingsLocalDeviceReason.MalformedPayload
    );
  }
  return settingsLocalSyncPolicyReady(
    level,
    hasRecordedSyncConsent(record, organizationId)
  );
}

async function settleSyncPolicyWrite(
  pending: Promise<unknown>
): Promise<SettingsLocalSyncPolicyProjection> {
  const raw = await pending.catch(() => UNREADABLE);
  if (raw === UNREADABLE) {
    return settingsLocalSyncPolicyError(SettingsLocalDeviceReason.ReadFailed);
  }
  const reply = syncConsentReplySchema.safeParse(raw);
  if (!reply.success) {
    return settingsLocalSyncPolicyError(
      SettingsLocalDeviceReason.MalformedPayload
    );
  }
  const level = toDataSyncLevel(reply.data.level);
  if (level === undefined) {
    return settingsLocalSyncPolicyError(
      SettingsLocalDeviceReason.MalformedPayload
    );
  }
  return settingsLocalSyncPolicyReady(level);
}

function parseSyncPolicyLevel(raw: unknown): DataSyncLevel | undefined {
  const parsed = syncPolicyLevelReplySchema.safeParse(raw);
  return parsed.success ? toDataSyncLevel(parsed.data.level) : undefined;
}

const syncConsentReplySchema = z.object({
  level: z.unknown().optional(),
  organizationId: z.string().nullable(),
});

const syncPolicyLevelReplySchema = z.object({
  level: z.unknown().optional(),
});
