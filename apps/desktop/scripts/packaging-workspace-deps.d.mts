export type DesktopRuntimeClosureMember = {
  packageName: string;
  packageDir: string;
};

export declare const DESKTOP_RUNTIME_CLOSURE: readonly DesktopRuntimeClosureMember[];

export declare function resolveWorkspaceDependencyTarget(
  dependencyKey: string,
  sourceSpec: string
): string;

export declare function isWorkspaceProtocolSpec(spec: unknown): boolean;
