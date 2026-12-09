import type {
  AgentCoachingAction,
  AgentCoachingTip,
} from "./agent-coaching-types";

export function buildActionDraft(
  tip: AgentCoachingTip,
  action: AgentCoachingAction
): string {
  if (tip.proposedArtifact?.trim()) {
    return tip.proposedArtifact;
  }
  const lines: string[] = [
    `# ${action.label} — ${tip.title}`,
    "",
    tip.body,
    "",
    "## Why this matters",
    tip.whyItMatters,
    "",
    "## Steps",
    ...tip.detail.howToAct.map((step) => `- ${step}`),
    "",
    "## Experiment",
    tip.experiment,
  ];

  const candidate = tip.detail.candidateFromThisDryRun;
  if (candidate) {
    lines.push(
      "",
      "## Reusable skill candidate",
      candidate.suggestedWrapper,
      "",
      "### Output contract",
      ...candidate.outputContract.map((item) => `- ${item}`)
    );
    if (candidate.representativeCommands.length > 0) {
      lines.push(
        "",
        "### Representative commands",
        ...candidate.representativeCommands.map((command) => `- \`${command}\``)
      );
    }
  }

  return lines.join("\n");
}
