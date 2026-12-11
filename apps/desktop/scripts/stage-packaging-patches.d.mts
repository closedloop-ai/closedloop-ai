export type RuntimePackage = {
  name: string;
  version: string;
  snapshot: string;
};
export type RuntimePatchGraph = {
  packages: RuntimePackage[];
  signature: string;
};
export type RuntimePatchSelection = {
  graph: RuntimePatchGraph;
  patches: { selector: string; path: string }[];
};
export type PreparedRuntimePatches = {
  graph: RuntimePatchGraph;
  patches: { selector: string; path: string; hash: string }[];
};
export function selectStagedRuntimePatches(
  workspace: unknown,
  lockfile: unknown
): RuntimePatchSelection;
export function prepareStagedRuntimePatches(
  repoRoot: string,
  stageAppDir: string
): Promise<PreparedRuntimePatches>;
export function verifyStagedRuntimePatches(
  stageAppDir: string,
  prepared: PreparedRuntimePatches
): Promise<void>;
