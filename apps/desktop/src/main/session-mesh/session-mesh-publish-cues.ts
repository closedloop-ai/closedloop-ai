const MAX_TRACKED_AGENTS = 500;
const MAX_CUED_PER_AGENT = 200;
const MAX_EDITED_PER_AGENT = 200;
const MAX_CUES_PER_CONTEXT = 3;
const MAX_CUE_PATH_CHARS = 300;

export type SessionMeshPublishCue = { peerAgentId: string; path: string };

export class SessionMeshPublishCues {
  private readonly cued = new Map<string, Set<string>>();
  private readonly edited = new Map<string, Set<string>>();
  private readonly heldIn = new WeakMap<
    object,
    { key: string; pairs: string[] }
  >();

  noteEdited(input: {
    sourceKey: string;
    agentId: string;
    paths: readonly string[];
  }): void {
    if (!input.paths.length) {
      return;
    }
    const key = cueKey(input.sourceKey, input.agentId);
    const paths = [...(this.edited.get(key) ?? []), ...input.paths];
    this.edited.delete(key);
    this.edited.set(key, new Set(paths.slice(-MAX_EDITED_PER_AGENT)));
    if (this.edited.size > MAX_TRACKED_AGENTS) {
      this.edited.delete(this.edited.keys().next().value ?? "");
    }
  }

  take(input: {
    sourceKey: string;
    agentId: string;
    peers: readonly { agentId: string; paths?: unknown }[];
  }): SessionMeshPublishCue[] {
    const own =
      this.edited.get(cueKey(input.sourceKey, input.agentId)) ??
      new Set<string>();
    const seen = this.cued.get(cueKey(input.sourceKey, input.agentId));
    const cues: SessionMeshPublishCue[] = [];
    for (const peer of own.size ? input.peers : []) {
      for (const path of peerPaths(peer.paths)) {
        if (own.has(path) && !seen?.has(cuePair(peer.agentId, path))) {
          cues.push({ peerAgentId: peer.agentId, path });
        }
        if (cues.length === MAX_CUES_PER_CONTEXT) {
          return cues;
        }
      }
    }
    return cues;
  }

  hold<C extends object>(
    asked: {
      sourceKey: string;
      agentId: string;
      cues: readonly SessionMeshPublishCue[];
    },
    context: C
  ): C {
    if (!asked.cues.length) {
      return context;
    }
    const key = cueKey(asked.sourceKey, asked.agentId);
    const pairs = asked.cues.map((cue) => cuePair(cue.peerAgentId, cue.path));
    const seen = [...(this.cued.get(key) ?? []), ...pairs];
    this.cued.delete(key);
    this.cued.set(key, new Set(seen.slice(-MAX_CUED_PER_AGENT)));
    if (this.cued.size > MAX_TRACKED_AGENTS) {
      this.cued.delete(this.cued.keys().next().value ?? "");
    }
    this.heldIn.set(context, { key, pairs });
    return context;
  }

  releaseOf(context: object): void {
    const held = this.heldIn.get(context);
    this.heldIn.delete(context);
    const seen = held && this.cued.get(held.key);
    for (const pair of seen ? held.pairs : []) {
      seen?.delete(pair);
    }
  }

  clear(): void {
    this.cued.clear();
    this.edited.clear();
  }
}

export function sessionMeshPublishCueLines(
  cues: readonly SessionMeshPublishCue[]
): string[] {
  if (!cues.length) {
    return [];
  }
  return [
    "Session Mesh sees a live peer working on a path you are working on. This asks once; it does not decide. For each overlap, publish through the closedloop-session-mesh skill only if one of these holds: a claim addressed to that peer if you are editing the path, a discovery if you found a root cause in it, a blocker if you abandoned an approach there. Otherwise publish nothing.",
    ...cues.map(
      (cue) =>
        `Overlap: ${JSON.stringify(cue.path.slice(0, MAX_CUE_PATH_CHARS))} with live peer ${cue.peerAgentId}.`
    ),
  ];
}

function cueKey(sourceKey: string, agentId: string): string {
  return `${sourceKey}:${agentId}`;
}

function cuePair(peerAgentId: string, path: string): string {
  return JSON.stringify([peerAgentId, path]);
}

function peerPaths(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter(
    (path): path is string => typeof path === "string" && path.length > 0
  );
}
