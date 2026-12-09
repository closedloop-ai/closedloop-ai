export const DatadogSite = {
  Us1: "datadoghq.com",
  Us3: "us3.datadoghq.com",
  Us5: "us5.datadoghq.com",
  Eu1: "datadoghq.eu",
  Ap1: "ap1.datadoghq.com",
  Us1Fed: "ddog-gov.com",
} as const;

export type DatadogSite = (typeof DatadogSite)[keyof typeof DatadogSite];

export const DEFAULT_DD_SITE: DatadogSite = DatadogSite.Us1;

const ALLOWED_DD_SITES: ReadonlySet<string> = new Set<string>(
  Object.values(DatadogSite)
);

export function isAllowedDatadogSite(site: string): site is DatadogSite {
  return ALLOWED_DD_SITES.has(site);
}
