import {
  SESSION_COUNT_DATE_BASIS,
  SESSION_COUNT_DEVICE_SCOPE,
  SESSION_COUNT_OWNER_SCOPE,
  SESSION_COUNT_POPULATION,
  SESSION_COUNT_POPULATION_SCOPE,
  SESSION_COUNT_TIME_SCOPE,
  SESSION_COUNT_WORKSPACE_SCOPE,
  type SessionCountDateBasis,
  type SessionCountDeviceScope,
  type SessionCountOwnerScope,
  type SessionCountPopulation,
  type SessionCountTimeScope,
  type SessionCountWorkspaceScope,
} from "./session-count-population";

export const SESSION_COUNT_OWNER_SCOPE_PHRASES: Record<
  SessionCountOwnerScope,
  string
> = {
  [SESSION_COUNT_OWNER_SCOPE.CurrentUser]: "yours only",
  [SESSION_COUNT_OWNER_SCOPE.Organization]: "everyone in your org",
};

export const SESSION_COUNT_DEVICE_SCOPE_PHRASES: Record<
  SessionCountDeviceScope,
  string
> = {
  [SESSION_COUNT_DEVICE_SCOPE.ThisDevice]: "on this Mac",
  [SESSION_COUNT_DEVICE_SCOPE.AllSyncedDevices]: "on all your devices",
};

export const SESSION_COUNT_WORKSPACE_SCOPE_PHRASES: Record<
  SessionCountWorkspaceScope,
  string
> = {
  [SESSION_COUNT_WORKSPACE_SCOPE.CurrentWorkspace]: "in this workspace",
  [SESSION_COUNT_WORKSPACE_SCOPE.AllWorkspaces]: "in every workspace",
};

export const SESSION_COUNT_TIME_SCOPE_PHRASES: Record<
  SessionCountTimeScope,
  string
> = {
  [SESSION_COUNT_TIME_SCOPE.AllTime]: "no date limit",
  [SESSION_COUNT_TIME_SCOPE.SelectedWindow]: "in the selected date range",
  [SESSION_COUNT_TIME_SCOPE.LiveQueueDepth]: "so far this sync run",
};

export const SESSION_COUNT_DATE_BASIS_PHRASES: Record<
  SessionCountDateBasis,
  string
> = {
  [SESSION_COUNT_DATE_BASIS.NotWindowed]: "",
  [SESSION_COUNT_DATE_BASIS.LastActivity]: "dated by last activity",
  [SESSION_COUNT_DATE_BASIS.Started]: "dated by session start",
};

export const SESSION_COUNT_POPULATION_LABELS: Record<
  SessionCountPopulation,
  string
> = {
  [SESSION_COUNT_POPULATION.SessionsInWindowOrg]:
    "Sessions matching your filters",
  [SESSION_COUNT_POPULATION.SessionsInWindowThisDevice]:
    "Sessions matching your filters",
  [SESSION_COUNT_POPULATION.LocalSessionCorpus]: "Sessions found",
  [SESSION_COUNT_POPULATION.CloudSyncDeliveredSessions]: "Sessions uploaded",
  [SESSION_COUNT_POPULATION.CloudSyncInFlightSessions]:
    "Sessions ready to upload so far",
  [SESSION_COUNT_POPULATION.SettledImportSources]:
    "Import sources finished (imported, skipped, or given up on)",
  [SESSION_COUNT_POPULATION.DiscoveredImportSources]: "Import sources found",
  [SESSION_COUNT_POPULATION.MaintenanceRebuildSessions]: "Sessions rebuilt",
};

export const describeSessionCountScope = (
  population: SessionCountPopulation
): string => {
  const scope = SESSION_COUNT_POPULATION_SCOPE[population];
  return [
    SESSION_COUNT_OWNER_SCOPE_PHRASES[scope.owner],
    SESSION_COUNT_DEVICE_SCOPE_PHRASES[scope.device],
    SESSION_COUNT_WORKSPACE_SCOPE_PHRASES[scope.workspace],
    SESSION_COUNT_TIME_SCOPE_PHRASES[scope.time],
    SESSION_COUNT_DATE_BASIS_PHRASES[scope.dateBasis],
  ]
    .filter((phrase) => phrase.length > 0)
    .join(", ");
};

export const describeSessionCountPopulation = (
  population: SessionCountPopulation
): string =>
  `${SESSION_COUNT_POPULATION_LABELS[population]} (${describeSessionCountScope(population)})`;
