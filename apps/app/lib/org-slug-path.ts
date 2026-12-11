export function replaceOrgSlugSegment(
  pathname: string,
  nextOrgSlug: string
): string {
  const [, currentOrgSlug, ...rest] = pathname.split("/");

  if (!currentOrgSlug) {
    return `/${nextOrgSlug}`;
  }

  return `/${[nextOrgSlug, ...rest].join("/")}`;
}
