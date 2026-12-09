import { z } from "zod";

export const DesktopClientAttributionHeader = {
  InstallationId: "x-desktop-installation-id",
  ClientVersion: "x-desktop-client-version",
  ComputeTargetId: "x-desktop-compute-target-id",
} as const;

export type DesktopClientAttributionHeader =
  (typeof DesktopClientAttributionHeader)[keyof typeof DesktopClientAttributionHeader];

export const DESKTOP_CLIENT_VERSION_MAX_LENGTH = 64;

const DESKTOP_CLIENT_VERSION_PATTERN =
  /^\d+(\.\d+){0,3}(?:[-+][0-9A-Za-z]+(?:[.-][0-9A-Za-z]+)*)?$/;

export const DesktopInstallationIdSchema = z.uuid();

export const DesktopClientVersionSchema = z
  .string()
  .min(1)
  .max(DESKTOP_CLIENT_VERSION_MAX_LENGTH)
  .regex(DESKTOP_CLIENT_VERSION_PATTERN);

export type DesktopClientAttribution = {
  installationId?: string;
  clientVersion?: string;
};

export function buildDesktopClientAttributionHeaders(
  attribution: DesktopClientAttribution | undefined
): Record<string, string> {
  if (!attribution) {
    return {};
  }
  const installationId = DesktopInstallationIdSchema.safeParse(
    attribution.installationId
  );
  const clientVersion = DesktopClientVersionSchema.safeParse(
    attribution.clientVersion
  );
  return {
    ...(installationId.success && {
      [DesktopClientAttributionHeader.InstallationId]: installationId.data,
    }),
    ...(clientVersion.success && {
      [DesktopClientAttributionHeader.ClientVersion]: clientVersion.data,
    }),
  };
}

export function parseDesktopClientAttributionHeaders(
  headers: Headers
): DesktopClientAttribution {
  const installationId = DesktopInstallationIdSchema.safeParse(
    headers.get(DesktopClientAttributionHeader.InstallationId) ?? undefined
  );
  const clientVersion = DesktopClientVersionSchema.safeParse(
    headers.get(DesktopClientAttributionHeader.ClientVersion) ?? undefined
  );
  return {
    ...(installationId.success && { installationId: installationId.data }),
    ...(clientVersion.success && { clientVersion: clientVersion.data }),
  };
}

export const DesktopUpdaterRingHeader = "x-desktop-ring" as const;

export const DesktopComputeTargetIdSchema = z.uuid();

export type DesktopUpdaterRequestAttribution = {
  computeTargetId?: string | null;
  clientVersion?: string | null;
};

export const UpdaterHeaderRedirectSafety = {
  AnyOrigin: "any-origin",
  FirstPartyOnly: "first-party-only",
} as const;

export type UpdaterHeaderRedirectSafety =
  (typeof UpdaterHeaderRedirectSafety)[keyof typeof UpdaterHeaderRedirectSafety];

type DesktopUpdaterRequestFieldSpec = {
  header: DesktopClientAttributionHeader;
  schema: z.ZodType<string>;
  read: (
    attribution: DesktopUpdaterRequestAttribution
  ) => string | null | undefined;
  redirectSafety: UpdaterHeaderRedirectSafety;
};

const DesktopUpdaterRequestFields: Record<
  keyof DesktopUpdaterRequestAttribution,
  DesktopUpdaterRequestFieldSpec
> = {
  computeTargetId: {
    header: DesktopClientAttributionHeader.ComputeTargetId,
    schema: DesktopComputeTargetIdSchema,
    read: (attribution) => attribution.computeTargetId,
    redirectSafety: UpdaterHeaderRedirectSafety.FirstPartyOnly,
  },
  clientVersion: {
    header: DesktopClientAttributionHeader.ClientVersion,
    schema: DesktopClientVersionSchema,
    read: (attribution) => attribution.clientVersion,
    redirectSafety: UpdaterHeaderRedirectSafety.AnyOrigin,
  },
};

const REDIRECT_SAFE_UPDATER_HEADERS: ReadonlySet<string> = new Set(
  Object.values(DesktopUpdaterRequestFields)
    .filter(
      (field) => field.redirectSafety === UpdaterHeaderRedirectSafety.AnyOrigin
    )
    .map((field) => field.header.toLowerCase())
);

export function buildDesktopUpdaterRequestHeaders(
  attribution: DesktopUpdaterRequestAttribution
): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const field of Object.values(DesktopUpdaterRequestFields)) {
    const parsed = field.schema.safeParse(field.read(attribution));
    if (parsed.success) {
      headers[field.header] = parsed.data;
    }
  }
  return headers;
}

export function parseDesktopUpdaterComputeTargetId(
  headers: Headers
): string | undefined {
  const computeTargetId = DesktopComputeTargetIdSchema.safeParse(
    headers.get(DesktopClientAttributionHeader.ComputeTargetId) ?? undefined
  );
  return computeTargetId.success ? computeTargetId.data : undefined;
}

export function narrowDesktopUpdaterHeadersForRedirect<T>(
  headers: Readonly<Record<string, T>> | null | undefined
): Record<string, T> {
  const narrowed: Record<string, T> = {};
  if (!headers) {
    return narrowed;
  }
  for (const [name, value] of Object.entries(headers)) {
    if (REDIRECT_SAFE_UPDATER_HEADERS.has(name.toLowerCase())) {
      narrowed[name] = value;
    }
  }
  return narrowed;
}
