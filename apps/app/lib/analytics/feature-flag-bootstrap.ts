import { isProductionHost } from "@repo/analytics/environment";

export function bootstrapsFeatureFlags(
  suppressionSignal: string | undefined,
  declaredEnvironment: string | undefined,
  appUrl: string
): boolean {
  if (suppressionSignal !== "true") {
    return true;
  }
  if (isProductionHost(appUrl)) {
    return true;
  }
  return !declaresNonProduction(declaredEnvironment);
}

function declaresNonProduction(
  declaredEnvironment: string | undefined
): boolean {
  return (
    declaredEnvironment === "stage" || declaredEnvironment === "development"
  );
}
