export function isActiveDestination(
  activePath: string | null,
  href: string | null
): boolean {
  if (activePath === null || href === null) {
    return false;
  }
  return activePath === href || activePath.startsWith(`${href}/`);
}
