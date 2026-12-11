export function artifactLeadTrack(
  width: number,
  fixed: boolean,
  levels = 1
): string {
  const minimum =
    levels > 1
      ? `calc(${width}px + (var(--icon-lg) + var(--density-cozy)) * ${levels - 1})`
      : `${width}px`;
  return fixed ? minimum : `minmax(${minimum}, 1fr)`;
}
