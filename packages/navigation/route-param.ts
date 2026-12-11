import type { RouteParams } from "./navigation-adapter";

export function getStringRouteParam(params: RouteParams, key: string): string {
  const value = params[key];
  return typeof value === "string" ? value : "";
}
