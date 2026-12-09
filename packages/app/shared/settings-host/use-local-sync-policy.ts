"use client";

import type { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import type { SettingsLocalSyncPolicyProjection } from "@repo/api/src/types/settings-host-capabilities";
import {
  SettingsLocalDeviceReason,
  SettingsLocalDeviceStatus,
  settingsLocalSyncPolicyError,
} from "@repo/api/src/types/settings-host-capabilities";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSettingsHostAdapter } from "./provider";

export type LocalSyncPolicyState =
  | { status: "pending" }
  | { status: "settled"; projection: SettingsLocalSyncPolicyProjection };

export type LocalSyncPolicy = {
  supported: boolean;
  state: LocalSyncPolicyState;
  isWriting: boolean;
  writeOutcome: SettingsLocalSyncPolicyProjection | null;
  write: (level: DataSyncLevel) => void;
};

const PENDING: LocalSyncPolicyState = { status: "pending" };

function asFailedHostCall(): SettingsLocalSyncPolicyProjection {
  return settingsLocalSyncPolicyError(SettingsLocalDeviceReason.ReadFailed);
}

export function useLocalSyncPolicy(): LocalSyncPolicy {
  const { localSyncPolicy } = useSettingsHostAdapter();
  const [state, setState] = useState<LocalSyncPolicyState>(PENDING);
  const [isWriting, setIsWriting] = useState(false);
  const [writeOutcome, setWriteOutcome] =
    useState<SettingsLocalSyncPolicyProjection | null>(null);

  const latestHostCall = useRef(0);

  useEffect(() => {
    if (!localSyncPolicy) {
      return;
    }
    latestHostCall.current += 1;
    const generation = latestHostCall.current;
    setState(PENDING);
    setIsWriting(false);
    setWriteOutcome(null);
    localSyncPolicy
      .read()
      .catch(asFailedHostCall)
      .then((projection) => {
        if (generation !== latestHostCall.current) {
          return;
        }
        setState({ projection, status: "settled" });
      });
    return () => {
      latestHostCall.current += 1;
    };
  }, [localSyncPolicy]);

  const write = useCallback(
    (level: DataSyncLevel) => {
      if (!localSyncPolicy) {
        return;
      }
      latestHostCall.current += 1;
      const generation = latestHostCall.current;
      setIsWriting(true);
      setWriteOutcome(null);
      localSyncPolicy
        .write(level)
        .catch(asFailedHostCall)
        .then((projection) => {
          if (generation !== latestHostCall.current) {
            return;
          }
          setIsWriting(false);
          setWriteOutcome(projection);
          if (projection.status === SettingsLocalDeviceStatus.Ready) {
            setState({ projection, status: "settled" });
          }
        });
    },
    [localSyncPolicy]
  );

  return {
    isWriting,
    state,
    supported: localSyncPolicy !== undefined,
    write,
    writeOutcome,
  };
}
