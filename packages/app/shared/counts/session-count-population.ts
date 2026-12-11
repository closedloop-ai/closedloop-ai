export const SESSION_COUNT_UNIT = {
  Session: "session",
  ImportSource: "importSource",
} as const;
export type SessionCountUnit =
  (typeof SESSION_COUNT_UNIT)[keyof typeof SESSION_COUNT_UNIT];

export const SESSION_COUNT_OWNER_SCOPE = {
  CurrentUser: "currentUser",
  Organization: "organization",
} as const;
export type SessionCountOwnerScope =
  (typeof SESSION_COUNT_OWNER_SCOPE)[keyof typeof SESSION_COUNT_OWNER_SCOPE];

export const SESSION_COUNT_DEVICE_SCOPE = {
  ThisDevice: "thisDevice",
  AllSyncedDevices: "allSyncedDevices",
} as const;
export type SessionCountDeviceScope =
  (typeof SESSION_COUNT_DEVICE_SCOPE)[keyof typeof SESSION_COUNT_DEVICE_SCOPE];

export const SESSION_COUNT_WORKSPACE_SCOPE = {
  CurrentWorkspace: "currentWorkspace",
  AllWorkspaces: "allWorkspaces",
} as const;
export type SessionCountWorkspaceScope =
  (typeof SESSION_COUNT_WORKSPACE_SCOPE)[keyof typeof SESSION_COUNT_WORKSPACE_SCOPE];

export const SESSION_COUNT_TIME_SCOPE = {
  AllTime: "allTime",
  SelectedWindow: "selectedWindow",
  LiveQueueDepth: "liveQueueDepth",
} as const;
export type SessionCountTimeScope =
  (typeof SESSION_COUNT_TIME_SCOPE)[keyof typeof SESSION_COUNT_TIME_SCOPE];

export const SESSION_COUNT_DATE_BASIS = {
  NotWindowed: "notWindowed",
  LastActivity: "lastActivity",
  Started: "started",
} as const;
export type SessionCountDateBasis =
  (typeof SESSION_COUNT_DATE_BASIS)[keyof typeof SESSION_COUNT_DATE_BASIS];

export const SESSION_COUNT_POPULATION = {
  SessionsInWindowOrg: "sessionsInWindowOrg",
  SessionsInWindowThisDevice: "sessionsInWindowThisDevice",
  LocalSessionCorpus: "localSessionCorpus",
  CloudSyncDeliveredSessions: "cloudSyncDeliveredSessions",
  CloudSyncInFlightSessions: "cloudSyncInFlightSessions",
  SettledImportSources: "settledImportSources",
  DiscoveredImportSources: "discoveredImportSources",
  MaintenanceRebuildSessions: "maintenanceRebuildSessions",
} as const;
export type SessionCountPopulation =
  (typeof SESSION_COUNT_POPULATION)[keyof typeof SESSION_COUNT_POPULATION];

export type SessionCountPopulationScope = {
  readonly unit: SessionCountUnit;
  readonly owner: SessionCountOwnerScope;
  readonly device: SessionCountDeviceScope;
  readonly workspace: SessionCountWorkspaceScope;
  readonly time: SessionCountTimeScope;
  readonly dateBasis: SessionCountDateBasis;
};

export const SESSION_COUNT_POPULATION_SCOPE: Record<
  SessionCountPopulation,
  SessionCountPopulationScope
> = {
  [SESSION_COUNT_POPULATION.SessionsInWindowOrg]: {
    unit: SESSION_COUNT_UNIT.Session,
    owner: SESSION_COUNT_OWNER_SCOPE.Organization,
    device: SESSION_COUNT_DEVICE_SCOPE.AllSyncedDevices,
    workspace: SESSION_COUNT_WORKSPACE_SCOPE.AllWorkspaces,
    time: SESSION_COUNT_TIME_SCOPE.SelectedWindow,
    dateBasis: SESSION_COUNT_DATE_BASIS.LastActivity,
  },
  [SESSION_COUNT_POPULATION.SessionsInWindowThisDevice]: {
    unit: SESSION_COUNT_UNIT.Session,
    owner: SESSION_COUNT_OWNER_SCOPE.CurrentUser,
    device: SESSION_COUNT_DEVICE_SCOPE.ThisDevice,
    workspace: SESSION_COUNT_WORKSPACE_SCOPE.AllWorkspaces,
    time: SESSION_COUNT_TIME_SCOPE.SelectedWindow,
    dateBasis: SESSION_COUNT_DATE_BASIS.LastActivity,
  },
  [SESSION_COUNT_POPULATION.LocalSessionCorpus]: {
    unit: SESSION_COUNT_UNIT.Session,
    owner: SESSION_COUNT_OWNER_SCOPE.CurrentUser,
    device: SESSION_COUNT_DEVICE_SCOPE.ThisDevice,
    workspace: SESSION_COUNT_WORKSPACE_SCOPE.AllWorkspaces,
    time: SESSION_COUNT_TIME_SCOPE.AllTime,
    dateBasis: SESSION_COUNT_DATE_BASIS.NotWindowed,
  },
  [SESSION_COUNT_POPULATION.CloudSyncDeliveredSessions]: {
    unit: SESSION_COUNT_UNIT.Session,
    owner: SESSION_COUNT_OWNER_SCOPE.CurrentUser,
    device: SESSION_COUNT_DEVICE_SCOPE.ThisDevice,
    workspace: SESSION_COUNT_WORKSPACE_SCOPE.AllWorkspaces,
    time: SESSION_COUNT_TIME_SCOPE.LiveQueueDepth,
    dateBasis: SESSION_COUNT_DATE_BASIS.NotWindowed,
  },
  [SESSION_COUNT_POPULATION.CloudSyncInFlightSessions]: {
    unit: SESSION_COUNT_UNIT.Session,
    owner: SESSION_COUNT_OWNER_SCOPE.CurrentUser,
    device: SESSION_COUNT_DEVICE_SCOPE.ThisDevice,
    workspace: SESSION_COUNT_WORKSPACE_SCOPE.AllWorkspaces,
    time: SESSION_COUNT_TIME_SCOPE.LiveQueueDepth,
    dateBasis: SESSION_COUNT_DATE_BASIS.NotWindowed,
  },
  [SESSION_COUNT_POPULATION.DiscoveredImportSources]: {
    unit: SESSION_COUNT_UNIT.ImportSource,
    owner: SESSION_COUNT_OWNER_SCOPE.CurrentUser,
    device: SESSION_COUNT_DEVICE_SCOPE.ThisDevice,
    workspace: SESSION_COUNT_WORKSPACE_SCOPE.AllWorkspaces,
    time: SESSION_COUNT_TIME_SCOPE.AllTime,
    dateBasis: SESSION_COUNT_DATE_BASIS.NotWindowed,
  },
  [SESSION_COUNT_POPULATION.SettledImportSources]: {
    unit: SESSION_COUNT_UNIT.ImportSource,
    owner: SESSION_COUNT_OWNER_SCOPE.CurrentUser,
    device: SESSION_COUNT_DEVICE_SCOPE.ThisDevice,
    workspace: SESSION_COUNT_WORKSPACE_SCOPE.AllWorkspaces,
    time: SESSION_COUNT_TIME_SCOPE.AllTime,
    dateBasis: SESSION_COUNT_DATE_BASIS.NotWindowed,
  },
  [SESSION_COUNT_POPULATION.MaintenanceRebuildSessions]: {
    unit: SESSION_COUNT_UNIT.Session,
    owner: SESSION_COUNT_OWNER_SCOPE.CurrentUser,
    device: SESSION_COUNT_DEVICE_SCOPE.ThisDevice,
    workspace: SESSION_COUNT_WORKSPACE_SCOPE.AllWorkspaces,
    time: SESSION_COUNT_TIME_SCOPE.AllTime,
    dateBasis: SESSION_COUNT_DATE_BASIS.NotWindowed,
  },
};

export const ALL_SESSION_COUNT_POPULATIONS: readonly SessionCountPopulation[] =
  Object.values(SESSION_COUNT_POPULATION);

type SessionCountPopulationAuthPolicy =
  | { readonly counterpart: SessionCountPopulation }
  | { readonly noOrganizationTwinReason: string };

export const SESSION_COUNT_POPULATION_AUTH: Record<
  SessionCountPopulation,
  SessionCountPopulationAuthPolicy
> = {
  [SESSION_COUNT_POPULATION.SessionsInWindowOrg]: {
    counterpart: SESSION_COUNT_POPULATION.SessionsInWindowThisDevice,
  },
  [SESSION_COUNT_POPULATION.SessionsInWindowThisDevice]: {
    counterpart: SESSION_COUNT_POPULATION.SessionsInWindowOrg,
  },
  [SESSION_COUNT_POPULATION.LocalSessionCorpus]: {
    noOrganizationTwinReason:
      "The corpus is held by this device's local store.",
  },
  [SESSION_COUNT_POPULATION.CloudSyncDeliveredSessions]: {
    noOrganizationTwinReason: "Delivery belongs to this device's sync queue.",
  },
  [SESSION_COUNT_POPULATION.CloudSyncInFlightSessions]: {
    noOrganizationTwinReason:
      "In-flight work belongs to this device's sync queue.",
  },
  [SESSION_COUNT_POPULATION.SettledImportSources]: {
    noOrganizationTwinReason: "Import sources are enumerated on this device.",
  },
  [SESSION_COUNT_POPULATION.DiscoveredImportSources]: {
    noOrganizationTwinReason: "Discovery enumerates sources on this device.",
  },
  [SESSION_COUNT_POPULATION.MaintenanceRebuildSessions]: {
    noOrganizationTwinReason:
      "A rebuild operates on this device's local store.",
  },
};
