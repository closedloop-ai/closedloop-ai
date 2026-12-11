import type { SettingsHostCapabilities } from "@repo/api/src/types/settings-host-capabilities";
import {
  SettingsLocalDeviceReason,
  settingsLocalDeviceError,
} from "@repo/api/src/types/settings-host-capabilities";
import type { SettingsHostAdapter } from "./settings-host-adapter";
import { toSettingsHostCapabilities } from "./settings-host-adapter";

export type SettingsHostScope = {
  userId: string | null;
  organizationId: string | null;
};

export const SettingsHostReadOutcome = {
  Applied: "applied",
  Superseded: "superseded",
  ScopeChanged: "scope-changed",
  Disposed: "disposed",
} as const;

export type SettingsHostReadOutcome =
  (typeof SettingsHostReadOutcome)[keyof typeof SettingsHostReadOutcome];

export type SettingsHostReadResult =
  | {
      outcome: typeof SettingsHostReadOutcome.Applied;
      capabilities: SettingsHostCapabilities;
    }
  | {
      outcome: Exclude<
        SettingsHostReadOutcome,
        typeof SettingsHostReadOutcome.Applied
      >;
    };

export type SettingsHostCapabilityReader = {
  read: (scope: SettingsHostScope) => Promise<SettingsHostReadResult>;
  switchScope: (scope: SettingsHostScope) => void;
  dispose: () => void;
};

export function createSettingsHostCapabilityReader(
  adapter: SettingsHostAdapter
): SettingsHostCapabilityReader {
  let generation = 0;
  let activeScope: SettingsHostScope | null = null;
  let disposed = false;

  function beginGeneration(scope: SettingsHostScope): number {
    generation += 1;
    activeScope = scope;
    return generation;
  }

  async function read(
    scope: SettingsHostScope
  ): Promise<SettingsHostReadResult> {
    if (disposed) {
      return { outcome: SettingsHostReadOutcome.Disposed };
    }
    const startedGeneration = beginGeneration(scope);
    const localDevice = await adapter
      .readLocalDevice()
      .catch(() =>
        settingsLocalDeviceError(SettingsLocalDeviceReason.ReadFailed)
      );
    if (disposed) {
      return { outcome: SettingsHostReadOutcome.Disposed };
    }
    if (generation !== startedGeneration) {
      return {
        outcome: isSameSettingsHostScope(activeScope, scope)
          ? SettingsHostReadOutcome.Superseded
          : SettingsHostReadOutcome.ScopeChanged,
      };
    }
    return {
      outcome: SettingsHostReadOutcome.Applied,
      capabilities: toSettingsHostCapabilities(adapter.host, localDevice),
    };
  }

  return {
    read,
    switchScope: (scope) => {
      beginGeneration(scope);
    },
    dispose: () => {
      disposed = true;
      generation += 1;
      activeScope = null;
    },
  };
}

export function isSameSettingsHostScope(
  left: SettingsHostScope | null,
  right: SettingsHostScope | null
): boolean {
  if (!(left && right)) {
    return left === right;
  }
  return (
    left.userId === right.userId && left.organizationId === right.organizationId
  );
}
