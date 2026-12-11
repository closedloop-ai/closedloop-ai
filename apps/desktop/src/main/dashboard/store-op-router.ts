import type { PackScanCoordinator } from "../packs/pack-scan-coordinator.js";

export const RoutedStoreOp = {
  PackScannerRun: "packScanner.run",
} as const;
export type RoutedStoreOp = (typeof RoutedStoreOp)[keyof typeof RoutedStoreOp];

export type StoreOpRouterDeps = {
  packScanCoordinator: PackScanCoordinator | null;
  rawStoreOp: (name: string, args?: unknown[]) => Promise<unknown>;
};

export function routeStoreOp(
  name: string,
  args: unknown[],
  deps: StoreOpRouterDeps
): Promise<unknown> {
  if (name === RoutedStoreOp.PackScannerRun && deps.packScanCoordinator) {
    return deps.packScanCoordinator.run();
  }
  return deps.rawStoreOp(name, args);
}
