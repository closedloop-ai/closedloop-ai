const COST_STAT_RE = /\scost$/;

export function costStat(): HTMLElement {
  const stat = [
    ...document.querySelectorAll<HTMLElement>(".bq-stats > .bq-stat"),
  ].find((node) => COST_STAT_RE.test(node.textContent?.trim() ?? ""));
  if (!stat) {
    throw new Error("timeline header rendered no cost stat");
  }
  return stat;
}
