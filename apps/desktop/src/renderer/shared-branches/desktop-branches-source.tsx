import {
  type BranchesDataSource,
  createHttpBranchesDataSource,
} from "@repo/app/branches/data-source/branches-data-source";
import { BranchesLiveBridge } from "@repo/app/branches/data-source/branches-live-bridge";
import { BranchesDataSourceProvider } from "@repo/app/branches/data-source/provider";
import { useApiClient } from "@repo/app/shared/api/use-api-client";
import { type ReactNode, useMemo } from "react";
import { useDesktopBranchesConsumption } from "./desktop-branches-consumption";
import { createLocalBranchesDataSource } from "./local-branches-data-source";

export function DesktopBranchesSource({
  override,
  children,
}: {
  override?: BranchesDataSource;
  children: ReactNode;
}) {
  const { queryClient, queryIdentity, queryPolicy, useCanonicalCloudSource } =
    useDesktopBranchesConsumption();
  const apiClient = useApiClient();
  const localSource = useMemo(
    () => createLocalBranchesDataSource(window.desktopApi),
    []
  );
  const source = useMemo(() => {
    if (override) {
      return override;
    }
    return useCanonicalCloudSource
      ? createHttpBranchesDataSource(apiClient, { canonicalListQuery: false })
      : localSource;
  }, [override, useCanonicalCloudSource, apiClient, localSource]);

  return (
    <BranchesDataSourceProvider
      dataSource={source}
      queryClient={queryClient ?? undefined}
      queryIdentity={queryIdentity}
      queryPolicy={queryPolicy}
    >
      <BranchesLiveBridge />
      {children}
    </BranchesDataSourceProvider>
  );
}
