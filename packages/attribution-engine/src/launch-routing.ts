import type { Artifact } from "./evidence-terms.ts";
import {
  Basis,
  type Decision,
  decided,
  Reason,
  Remainder,
  unknown,
} from "./recipient.ts";
import { classifyAbsentLaunch } from "./rules/disputed.ts";

export const Relationship = {
  Launched: "Launched",
  LaunchedBy: "Launched by",
} as const;

export type Mix = { artifact: Artifact; weight: number }[];
export type LinkMix = { known: boolean; items: Mix };

export type LaunchEvidence = {
  childProduced: LinkMix;
  childUsedPrompt?: LinkMix;
  confirmed: boolean;
  malformedParentWrite: boolean;
  missingParentCall: boolean;
  parentUsed: LinkMix;
  unrelatedParentWrite?: boolean;
};

export const LaunchDirection = { Parent: "parent", Child: "child" } as const;
export type LaunchDirection =
  (typeof LaunchDirection)[keyof typeof LaunchDirection];

export function routeLaunch(
  direction: LaunchDirection,
  links: readonly LaunchEvidence[]
): Decision[] {
  const confirmed = links.filter((link) => link.confirmed);
  if (!confirmed.length) {
    return [unknown(Reason.MissingLaunch)];
  }
  return confirmed.flatMap((link) => choose(direction, link));
}

function choose(direction: LaunchDirection, link: LaunchEvidence): Decision[] {
  if (link.malformedParentWrite) {
    return [unknown(Reason.Conflict)];
  }
  if (link.missingParentCall) {
    return withAbsentCall(link.childProduced);
  }
  const preferred =
    direction === LaunchDirection.Parent
      ? (link.childUsedPrompt ?? link.childProduced)
      : link.parentUsed;
  const fallback =
    direction === LaunchDirection.Parent ? link.parentUsed : link.childProduced;
  if (!preferred.known) {
    return [unknown(Reason.MissingLaunch)];
  }
  if (preferred.items.length) {
    return equalLinkShare(preferred.items);
  }
  if (fallback.known && fallback.items.length) {
    return equalLinkShare(fallback.items);
  }
  if (fallback.known && !link.unrelatedParentWrite) {
    return [
      decided({ kind: Remainder.Other }, Basis.Launch, Reason.Orchestration),
    ];
  }
  return [unknown(Reason.MissingLaunch)];
}

function withAbsentCall(child: LinkMix): Decision[] {
  if (child.known && child.items.length) {
    return equalLinkShare(child.items);
  }
  if (child.known && classifyAbsentLaunch(false) === "orchestration") {
    return [
      decided({ kind: Remainder.Other }, Basis.Launch, Reason.Orchestration),
    ];
  }
  return [unknown(Reason.MissingLaunch)];
}

function equalLinkShare(mix: Mix): Decision[] {
  const total = mix.reduce((sum, { weight }) => sum + weight, 0);
  return mix.map(({ artifact, weight }) => ({
    ...decided(artifact, Basis.Launch, Reason.PeerWork),
    weight: total > 0 ? weight / total : 1 / mix.length,
  }));
}
