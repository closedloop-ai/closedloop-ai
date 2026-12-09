import { SETTINGS_ROUTE } from "@repo/api/src/types/settings-panel";

const NEXT_URL_HEADER = "next-url";

export function withoutSettingsSelfInterception(
  pathname: string,
  headers: Headers
): Headers | null {
  if (
    headers.get(NEXT_URL_HEADER) !== pathname ||
    !isOrgSettingsPath(pathname)
  ) {
    return null;
  }
  const forwarded = new Headers(headers);
  forwarded.delete(NEXT_URL_HEADER);
  return forwarded;
}

function isOrgSettingsPath(pathname: string): boolean {
  const [empty, orgSlug, ...rest] = pathname.split("/");
  return (
    empty === "" && Boolean(orgSlug) && `/${rest.join("/")}` === SETTINGS_ROUTE
  );
}
