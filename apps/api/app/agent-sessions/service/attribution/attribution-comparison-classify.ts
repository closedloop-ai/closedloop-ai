import { evidenceProvenanceKind } from "@repo/api/src/types/attribution-provenance-kind";
import {
  ProvenanceRelationshipKind,
  RELATED_SESSION_ELIGIBLE_KINDS,
} from "@repo/api/src/types/provenance-relationship";
import {
  branchLaneParticipationKind,
  classifySessionLinkKind,
} from "../provenance-eligibility";

const STRENGTH: readonly ProvenanceRelationshipKind[] = [
  ProvenanceRelationshipKind.Production,
  ProvenanceRelationshipKind.Contribution,
  ProvenanceRelationshipKind.Comment,
  ProvenanceRelationshipKind.Invocation,
  ProvenanceRelationshipKind.Usage,
  ProvenanceRelationshipKind.Reference,
];

export const AbsentEvidenceGroup = {
  EvidenceSyncedNoClaim: "evidenceSyncedNoClaim",
  DesktopNotUpgraded: "desktopNotUpgraded",
  PredatesReceipts: "predatesReceipts",
  NoRetainedTranscript: "noRetainedTranscript",
} as const;
export type AbsentEvidenceGroup =
  (typeof AbsentEvidenceGroup)[keyof typeof AbsentEvidenceGroup];

export type ComparisonLink = {
  sourceId: string;
  targetId: string;
  linkType: string;
  branchParticipation: string | null;
  metadata: unknown;
};

export type ComparisonEvidence = {
  id: string;
  relationshipKind: string;
  outcome: string;
  source: string;
};

export type LinkComparison = {
  flagOff: ProvenanceRelationshipKind;
  flagOn: ProvenanceRelationshipKind | null;
  drop: "readOrReference" | "absentEvidence" | null;
  added: boolean;
};

export function compareLink(
  link: ComparisonLink,
  evidence: readonly ComparisonEvidence[]
): LinkComparison {
  const flagOff = classifySessionLinkKind(link);
  const participation = branchLaneParticipationKind(link);
  const kinds = [
    ...evidence.flatMap(
      (row) => evidenceProvenanceKind(row.relationshipKind) ?? []
    ),
    ...(participation ? [participation] : []),
  ];
  const flagOn = STRENGTH.find((kind) => kinds.includes(kind)) ?? null;
  const eligibleOff = isEligible(flagOff);
  const eligibleOn = flagOn !== null && isEligible(flagOn);
  let drop: LinkComparison["drop"] = null;
  if (eligibleOff && !eligibleOn) {
    drop = evidence.length > 0 ? "readOrReference" : "absentEvidence";
  }
  return { flagOff, flagOn, drop, added: !eligibleOff && eligibleOn };
}

function isEligible(kind: ProvenanceRelationshipKind): boolean {
  return RELATED_SESSION_ELIGIBLE_KINDS.includes(kind);
}

export function absentEvidenceGroup(session: {
  hasEvidenceSnapshot: boolean;
  syncedAt: Date;
  hasCloudTranscript: boolean;
  receiptsEpoch: Date | null;
}): AbsentEvidenceGroup {
  if (session.hasEvidenceSnapshot) {
    return AbsentEvidenceGroup.EvidenceSyncedNoClaim;
  }
  if (session.receiptsEpoch && session.syncedAt >= session.receiptsEpoch) {
    return AbsentEvidenceGroup.DesktopNotUpgraded;
  }
  return session.hasCloudTranscript
    ? AbsentEvidenceGroup.PredatesReceipts
    : AbsentEvidenceGroup.NoRetainedTranscript;
}

export type ComparisonSection = {
  links: {
    total: number;
    agree: number;
    disagree: number;
    addedByEvidence: number;
    droppedForReadOrReference: number;
    droppedForAbsentEvidence: number;
  };
  transitions: Record<string, number>;
  disagreements: {
    total: number;
    sample: {
      sessionId: string;
      targetId: string;
      flagOff: string;
      flagOn: string | null;
      evidence: ComparisonEvidence[];
    }[];
  };
  absentEvidenceSessions: Record<AbsentEvidenceGroup, number> & {
    splitIsEstimate: true;
  };
};

export const DISAGREEMENT_SAMPLE = 200;

export function emptySection(): ComparisonSection {
  return {
    links: {
      total: 0,
      agree: 0,
      disagree: 0,
      addedByEvidence: 0,
      droppedForReadOrReference: 0,
      droppedForAbsentEvidence: 0,
    },
    transitions: {},
    disagreements: { total: 0, sample: [] },
    absentEvidenceSessions: {
      [AbsentEvidenceGroup.EvidenceSyncedNoClaim]: 0,
      [AbsentEvidenceGroup.DesktopNotUpgraded]: 0,
      [AbsentEvidenceGroup.PredatesReceipts]: 0,
      [AbsentEvidenceGroup.NoRetainedTranscript]: 0,
      splitIsEstimate: true,
    },
  };
}

export function recordLink(
  sections: readonly ComparisonSection[],
  link: ComparisonLink,
  evidence: readonly ComparisonEvidence[],
  comparison: LinkComparison
): void {
  const transition = `${comparison.flagOff}->${comparison.flagOn ?? "none"}`;
  const disagrees = comparison.flagOff !== comparison.flagOn;
  for (const section of sections) {
    section.links.total += 1;
    section.links[disagrees ? "disagree" : "agree"] += 1;
    section.links.addedByEvidence += comparison.added ? 1 : 0;
    if (comparison.drop === "readOrReference") {
      section.links.droppedForReadOrReference += 1;
    } else if (comparison.drop === "absentEvidence") {
      section.links.droppedForAbsentEvidence += 1;
    }
    section.transitions[transition] =
      (section.transitions[transition] ?? 0) + 1;
    if (disagrees) {
      section.disagreements.total += 1;
      if (section.disagreements.sample.length < DISAGREEMENT_SAMPLE) {
        section.disagreements.sample.push({
          sessionId: link.sourceId,
          targetId: link.targetId,
          flagOff: comparison.flagOff,
          flagOn: comparison.flagOn,
          evidence: [...evidence],
        });
      }
    }
  }
}
