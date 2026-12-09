import {
  type AttributionOptions,
  type CaptureSummary,
  summarizeCapture,
} from "./attribution.ts";
import type { CaptureSpool } from "./corpus-spool.ts";
import {
  type ConfirmedLaunch,
  type CrossSessionIndex,
  LaunchProof,
} from "./cross-session.ts";
import { artifactKey } from "./evidence-terms.ts";
import {
  LaunchDirection,
  type LaunchEvidence,
  type LinkMix,
  routeLaunch,
} from "./launch-routing.ts";
import { type Decision, Reason, unknown } from "./recipient.ts";
import type { PromptMix } from "./rules/child-prompt-use.ts";

type LaunchSlot = { childThread?: string; evidence: LaunchEvidence };
type ChildLink = {
  assignment?: string;
  evidence: LaunchEvidence;
  unambiguous: boolean;
};
type Outgoing = { pool: Decision[]; peers?: ReadonlyMap<string, Decision[]> };
type Produced = { mix: LinkMix; prompt?: PromptMix };

export class CorpusLinks {
  private readonly spool: CaptureSpool;
  private readonly index: CrossSessionIndex;
  private readonly paying: boolean;
  private readonly cache = new Map<number, CaptureSummary>();

  constructor(spool: CaptureSpool, index: CrossSessionIndex, paying = true) {
    this.paying = paying;
    this.spool = spool;
    this.index = index;
  }

  async options(capture: number): Promise<AttributionOptions> {
    const options = { crossEdges: this.index.fingerprintEdges(capture) };
    const links = this.index.launches(capture, this.paying);
    if (!links.length) {
      return options;
    }
    const launch = new Map<number, Decision[]>();
    const child = new Map<number, Decision[]>();
    const confirmedChildProcesses = new Set<number>();
    const guardedChildAssignments = new Map<number, string | undefined>();
    const byCall = new Map<number, LaunchSlot[]>();
    const byChildProcess = new Map<number, ChildLink[]>();
    for (const link of links) {
      const evidence = await this.evidence(link);
      if (link.parentCapture === capture) {
        const group = byCall.get(link.parentNode) ?? [];
        const childThread = (await this.summary(link.childCapture)).threadIds[
          link.childProcess
        ];
        group.push({ childThread, evidence });
        byCall.set(link.parentNode, group);
      } else {
        const group = byChildProcess.get(link.childProcess) ?? [];
        const childThread = (await this.summary(capture)).threadIds[
          link.childProcess
        ];
        const assignment = childThread
          ? (await this.summary(link.parentCapture)).agentAssignments
              .get(link.parentNode)
              ?.get(childThread)
          : undefined;
        group.push({
          assignment,
          evidence,
          unambiguous: link.parentCall !== "ambiguous",
        });
        byChildProcess.set(link.childProcess, group);
      }
    }
    const summary = await this.summary(capture);
    const rosters = new Map(summary.launchRosters);
    const outgoing = new Map<number, Outgoing>();
    for (const [node, group] of byCall) {
      const parts = routeRoster(group, rosters.get(node));
      outgoing.set(node, parts);
      launch.set(node, parts.pool);
    }
    routeIncoming(
      byChildProcess,
      child,
      confirmedChildProcesses,
      guardedChildAssignments
    );
    const targets = new Map(summary.followerTargets);
    for (const [follower, call] of summary.launchFollowers) {
      const parts = outgoing.get(call);
      if (parts) {
        launch.set(follower, reportShares(parts, targets.get(follower) ?? []));
      }
    }
    return {
      ...options,
      launch,
      child,
      confirmedChildProcesses,
      guardedChildAssignments,
    };
  }

  private async evidence(link: ConfirmedLaunch): Promise<LaunchEvidence> {
    const parent = await this.summary(link.parentCapture);
    const missingParentCall = link.parentCall === "absent";
    const produced = await this.produced(
      link.childCapture,
      link.childProcess,
      new Set([link.parentCapture])
    );
    const sentPrompt = parent.launchPrompts?.find(
      ([node]) => node === link.parentNode
    )?.[1];
    const childUsedPrompt =
      link.proof === LaunchProof.ProcessChain &&
      produced.prompt &&
      produced.prompt.body === sentPrompt &&
      (await this.uniqueReply(link, produced.prompt.body, true))
        ? produced.prompt.mix
        : undefined;
    const report = await this.consumedReport(link, parent);
    const parentUsed =
      report ??
      (link.proof
        ? await this.processUse(link, parent)
        : (parent.parentUse.find(([node]) => node === link.parentNode)?.[1] ??
          unseen));
    return {
      confirmed: true,
      childProduced: produced.mix,
      childUsedPrompt,
      parentUsed,
      ...(report
        ? { malformedParentWrite: false }
        : parentWriteGuard(link, parent, [
            produced.mix,
            parentUsed,
            childUsedPrompt,
          ])),
      missingParentCall,
    };
  }

  private async consumedReport(
    link: ConfirmedLaunch,
    parent: CaptureSummary
  ): Promise<LinkMix | undefined> {
    if (link.parentCall !== undefined || !parent.consumedReports.length) {
      return;
    }
    const child = await this.summary(link.childCapture);
    const worker = child.threadIds[link.childProcess];
    return parent.consumedReports.find(
      (report) => report.node === link.parentNode && report.worker === worker
    )?.mix;
  }

  private async processUse(
    link: ConfirmedLaunch,
    parent: CaptureSummary
  ): Promise<LinkMix> {
    const candidates = parent.handbackUse.filter(
      ({ node }) => node === link.parentNode
    );
    if (!candidates.length) {
      return unseen;
    }
    const possible =
      link.proof === LaunchProof.InheritedStamp
        ? this.launchGroup(link).filter(
            (edge) => edge.proof === LaunchProof.InheritedStamp
          )
        : [link];
    const replies = new Set<string>();
    for (const edge of possible) {
      const reply = await this.reply(edge);
      if (reply) {
        replies.add(reply);
      }
    }
    const matching = candidates.filter(({ digest }) => replies.has(digest));
    const use = matching.length === 1 ? matching[0] : undefined;
    if (
      !use ||
      (use.uniqueWorkerRequired && link.proof !== LaunchProof.ProcessChain)
    ) {
      return unseen;
    }
    if (
      link.proof === LaunchProof.ProcessChain &&
      !(await this.uniqueReply(link, use.digest, use.uniqueWorkerRequired))
    ) {
      return unseen;
    }
    return use.mix;
  }

  private async uniqueReply(
    link: ConfirmedLaunch,
    digest: string,
    uniqueWorkerRequired?: true
  ): Promise<boolean> {
    for (const peer of this.launchGroup(link)) {
      if (
        (peer.childCapture !== link.childCapture ||
          peer.childProcess !== link.childProcess) &&
        (uniqueWorkerRequired || (await this.reply(peer)) === digest)
      ) {
        return false;
      }
    }
    return true;
  }

  private launchGroup(link: ConfirmedLaunch): ConfirmedLaunch[] {
    return this.index
      .launches(link.parentCapture, this.paying)
      .filter(
        (edge) =>
          edge.parentCapture === link.parentCapture &&
          edge.parentNode === link.parentNode
      );
  }

  private async reply(link: ConfirmedLaunch): Promise<string | undefined> {
    return (await this.summary(link.childCapture)).finalReplies.find(
      ([process]) => process === link.childProcess
    )?.[1];
  }

  private async produced(
    capture: number,
    process: number,
    ancestors: ReadonlySet<number>
  ): Promise<Produced> {
    if (ancestors.has(capture)) {
      return { mix: unseen };
    }
    const childAncestors = new Set([...ancestors, capture]);
    const summary = await this.summary(capture);
    const local =
      summary.processMix.find(([index]) => index === process)?.[1] ?? empty;
    const links = this.index
      .launches(capture, this.paying)
      .filter(
        (link) =>
          link.parentCapture === capture && link.parentProcess === process
      );
    const candidates = [local];
    for (const link of links) {
      candidates.push(
        (
          await this.produced(
            link.childCapture,
            link.childProcess,
            childAncestors
          )
        ).mix
      );
    }
    const items = new Map(
      candidates.flatMap(({ items: mix }) =>
        mix.map(
          (entry) =>
            [
              JSON.stringify([
                entry.artifact.kind,
                entry.artifact.id,
                entry.artifact.repo,
              ]),
              entry,
            ] as const
        )
      )
    );
    const known = candidates.every((item) => item.known);
    const prompt =
      known && !links.length
        ? summary.promptUse?.find(([index]) => index === process)?.[1]
        : undefined;
    return { mix: { known, items: [...items.values()] }, prompt };
  }

  private async summary(capture: number): Promise<CaptureSummary> {
    const existing = this.cache.get(capture);
    if (existing) {
      return existing;
    }
    const graph = await this.spool.load(capture);
    const summary = summarizeCapture(
      graph,
      this.index.fingerprintEdges(capture)
    );
    this.cache.set(capture, summary);
    return summary;
  }
}

const unseen: LinkMix = { known: false, items: [] };
const empty: LinkMix = { known: true, items: [] };

function routeRoster(
  group: readonly LaunchSlot[],
  roster?: readonly string[] | null
): Outgoing {
  if (roster === undefined) {
    return {
      pool: routeLaunch(
        LaunchDirection.Parent,
        group.map(({ evidence }) => evidence)
      ),
    };
  }
  if (roster === null) {
    return { pool: [unknown(Reason.Conflict)] };
  }
  const confirmed = new Map<string, LaunchEvidence | null>();
  for (const { childThread, evidence } of group) {
    if (!(childThread && roster.includes(childThread))) {
      return { pool: [unknown(Reason.Conflict)] };
    }
    confirmed.set(childThread, confirmed.has(childThread) ? null : evidence);
  }
  const peers = new Map(
    roster.map((thread): [string, Decision[]] => {
      const evidence = confirmed.get(thread);
      if (evidence === null) {
        return [thread, [unknown(Reason.Conflict)]];
      }
      const decisions = evidence
        ? routeLaunch(LaunchDirection.Parent, [evidence])
        : [unknown(Reason.MissingLaunch)];
      return [thread, decisions];
    })
  );
  return { peers, pool: [...peers.values()].flat() };
}

function reportShares(
  outgoing: Outgoing,
  targets: readonly string[]
): Decision[] {
  const specific = Array.from(outgoing.peers ?? []).flatMap(
    ([thread, shares]) => (targets.includes(thread) ? shares : [])
  );
  return specific.length ? specific : outgoing.pool;
}

function parentWriteGuard(
  link: ConfirmedLaunch,
  parent: CaptureSummary,
  mixes: readonly (LinkMix | undefined)[]
): Pick<LaunchEvidence, "malformedParentWrite" | "unrelatedParentWrite"> {
  const launchTurn = parent.agentLaunchTurns.get(link.parentNode);
  const exact = new Set(
    mixes.flatMap(
      (mix) => mix?.items.map(({ artifact }) => artifactKey(artifact)) ?? []
    )
  );
  let unrelatedParentWrite = false;
  for (const [node, process] of parent.uncertainWrites) {
    if (
      process !== link.parentProcess ||
      (link.parentCall !== "absent" && node < link.parentNode)
    ) {
      continue;
    }
    const write = parent.unsettledContexts.get(node);
    if (
      link.parentCall !== undefined ||
      launchTurn === undefined ||
      write?.turn === launchTurn ||
      (write?.target && exact.has(artifactKey(write.target)))
    ) {
      return { malformedParentWrite: true };
    }
    unrelatedParentWrite = true;
  }
  return { malformedParentWrite: false, unrelatedParentWrite };
}

function routeIncoming(
  byChildProcess: ReadonlyMap<number, ChildLink[]>,
  child: Map<number, Decision[]>,
  confirmedChildProcesses: Set<number>,
  guardedChildAssignments: Map<number, string | undefined>
): void {
  for (const [process, group] of byChildProcess) {
    child.set(
      process,
      routeLaunch(
        LaunchDirection.Child,
        group.map(({ evidence }) => evidence)
      )
    );
    const [link] = group;
    if (group.length === 1 && link?.unambiguous) {
      confirmedChildProcesses.add(process);
      if (link.evidence.unrelatedParentWrite) {
        guardedChildAssignments.set(process, link.assignment);
      }
    }
  }
}
