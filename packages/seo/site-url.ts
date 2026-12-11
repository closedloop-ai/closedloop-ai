const protocol = process.env.NODE_ENV === "production" ? "https" : "http";
const ABSOLUTE_URL_PATTERN = /^[a-z][a-z0-9+.-]*:\/\//i;

export function siteUrl(value: string | undefined): URL | undefined {
  if (!value) {
    return undefined;
  }

  return new URL(
    ABSOLUTE_URL_PATTERN.test(value) ? value : `${protocol}://${value}`
  );
}
