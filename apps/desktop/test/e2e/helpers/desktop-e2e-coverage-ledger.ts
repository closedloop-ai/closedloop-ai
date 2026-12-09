import type {
  EventOf,
  FlushMarker,
  LedgerEvent,
  LogEnd,
  RawTake,
  RawTakeScript,
} from "./desktop-e2e-coverage-ledger-events";

export const DocumentLoss = {
  AttachFailed: "attach_failed",
  StartFailed: "start_failed",
  Detached: "detached",
  FlushNotRun: "flush_not_run",
  PidUnknown: "pid_unknown",
  ContextIdReused: "context_id_reused",
  UnresolvedContext: "unresolved_context",
  ScriptIdentityConflict: "script_identity_conflict",
  SharedProcess: "shared_process",
  SubframeBuildScript: "subframe_build_script",
  ContextUnassigned: "context_unassigned",
  PrecommitUnattributed: "precommit_unattributed",
  CommitWithoutContext: "commit_without_context",
  Crashed: "crashed",
  Replaced: "replaced",
  ClosedBeforeApp: "closed_before_app",
  TakeRepeated: "take_repeated",
  TakeTimeout: "take_timeout",
  TakeFailed: "take_failed",
  TakeRacedNavigation: "take_raced_navigation",
  UnattributedScript: "unattributed_script",
  CommittedAfterTake: "committed_after_take",
} as const;
export type DocumentLoss = (typeof DocumentLoss)[keyof typeof DocumentLoss];
const PRECEDENCE: readonly DocumentLoss[] = Object.values(DocumentLoss);

export const START_CAP_MS = 5000;

export type JudgeInput = {
  launch: string;
  events: LedgerEvent[];
  takes: ReadonlyMap<number, RawTake>;
  flush: FlushMarker | null;
  end: LogEnd | null;
  isBuildUrl: (url: string) => boolean;
};

export type JudgedDocument = {
  window: number;
  document: number;
  url: string;
  pageUrl: string;
  reason: DocumentLoss | null;
  scripts: (RawTakeScript & { sha256: string | null })[];
};

export type Judgement = {
  mainPid: number;
  documents: JudgedDocument[];
  leftovers: { window: number; document: number; scripts: number }[];
  notKept: { app: number; other: number };
  leftoverOther: number;
};

type Doc = {
  k: number;
  url: string;
  pageUrl: string;
  lifetime: number;
  seq: number;
  endSeq: number | null;
  end: DocumentLoss | null;
  losses: Set<DocumentLoss>;
};
type Ctx = {
  lifetime: number;
  id: number;
  frameId: string | null;
  isDefault: boolean;
  interval: number;
  doc: Doc | null;
  seq: number;
};
type Script = { url: string; hash: string | null; ctx: number; seq: number };
type Lifetime = {
  pid: number;
  startSeq: number;
  endSeq: number | null;
  intervals: number;
};
type Wc = {
  id: number;
  attachFailed: boolean;
  attachedMs: number | null;
  ackMs: number | null;
  startFailed: boolean;
  firstCommitMs: number | null;
  docs: Doc[];
  lifetimes: Lifetime[];
  mainFrameId: string | null;
  detaches: number[];
  marks: { seq: number; lifetime: number | null; reason: DocumentLoss }[];
  splitNext: boolean;
  contexts: Map<string, Ctx>;
  scripts: Map<string, Script>;
  takeIssued: EventOf<"take_issued"> | null;
  takeIssuedSeq: number | null;
  takenDoc: Doc | null;
  takeEnd: { ev: LedgerEvent; seq: number } | null;
  takeRepeatedSeq: number | null;
};

const key = (lifetime: number, id: number | string) => `${lifetime}|${id}`;

function newWc(id: number): Wc {
  return {
    id,
    attachFailed: false,
    attachedMs: null,
    ackMs: null,
    startFailed: false,
    firstCommitMs: null,
    docs: [],
    lifetimes: [],
    mainFrameId: null,
    marks: [],
    detaches: [],
    splitNext: false,
    contexts: new Map(),
    scripts: new Map(),
    takeIssued: null,
    takeIssuedSeq: null,
    takenDoc: null,
    takeEnd: null,
    takeRepeatedSeq: null,
  };
}

function docsFrom(wc: Wc, seq: number, lifetime: number | null): Doc[] {
  return wc.docs.filter(
    (d) =>
      (lifetime === null || d.lifetime === lifetime) &&
      (d.endSeq === null || d.endSeq > seq)
  );
}

function mark(
  wc: Wc,
  seq: number,
  lifetime: number | null,
  reason: DocumentLoss
): void {
  wc.marks.push({ seq, lifetime, reason });
}

function lose(docs: Doc[], reason: DocumentLoss): void {
  for (const d of docs) {
    d.losses.add(reason);
  }
}

function liveDoc(wc: Wc): Doc | null {
  const last = wc.docs.at(-1);
  return last && last.endSeq === null ? last : null;
}

function endLive(wc: Wc, seq: number, reason: DocumentLoss): void {
  const live = liveDoc(wc);
  if (live) {
    live.endSeq = seq;
    live.end = reason;
  }
}

function lifetimeOf(wc: Wc, pid: number | null, seq: number): number | null {
  if (pid === null || pid <= 0) {
    mark(wc, seq, null, DocumentLoss.PidUnknown);
    return null;
  }
  const current = wc.lifetimes.at(-1);
  if (current && current.pid === pid && !wc.splitNext) {
    return wc.lifetimes.length - 1;
  }
  wc.splitNext = false;
  if (current) {
    current.endSeq = seq;
  }
  wc.lifetimes.push({ pid, startSeq: seq, endSeq: null, intervals: 0 });
  return wc.lifetimes.length - 1;
}

function onContext(wc: Wc, e: EventOf<"ctx_created">, seq: number): void {
  const lt = lifetimeOf(wc, e.pid, seq);
  if (lt === null) {
    return;
  }
  const k = key(lt, e.id);
  if (wc.contexts.has(k)) {
    mark(wc, seq, lt, DocumentLoss.ContextIdReused);
    return;
  }
  if (wc.mainFrameId === null && e.isDefault) {
    wc.mainFrameId = e.frameId;
  }
  const live = liveDoc(wc);
  wc.contexts.set(k, {
    lifetime: lt,
    id: e.id,
    frameId: e.frameId,
    isDefault: e.isDefault,
    interval: wc.lifetimes[lt]?.intervals ?? 0,
    doc: live && live.lifetime === lt ? live : null,
    seq,
  });
}

function onScript(wc: Wc, e: EventOf<"script">, seq: number): void {
  const lt = lifetimeOf(wc, e.pid, seq);
  if (lt === null) {
    return;
  }
  const k = key(lt, e.scriptId);
  const earlier = wc.scripts.get(k);
  if (earlier) {
    if (earlier.url !== e.url || earlier.hash !== e.hash) {
      mark(wc, seq, lt, DocumentLoss.ScriptIdentityConflict);
    }
    return;
  }
  wc.scripts.set(k, { url: e.url, hash: e.hash, ctx: e.ctx, seq });
}

function onNavigate(wc: Wc, e: EventOf<"did_navigate">, seq: number): void {
  const lt = lifetimeOf(wc, e.pid, seq);
  endLive(wc, seq, DocumentLoss.Replaced);
  const doc: Doc = {
    k: wc.docs.length,
    url: e.url,
    pageUrl: e.url,
    lifetime: lt ?? -1,
    seq,
    endSeq: null,
    end: null,
    losses: new Set(),
  };
  wc.docs.push(doc);
  wc.firstCommitMs ??= e.ms;
}

function beforeTake(wc: Wc, seq: number): boolean {
  return wc.takeIssuedSeq === null || seq < wc.takeIssuedSeq;
}

function onLifecycle(wc: Wc, e: LedgerEvent, seq: number): void {
  if (e.ev === "gone") {
    wc.splitNext = true;
    if (beforeTake(wc, seq)) {
      endLive(wc, seq, DocumentLoss.Crashed);
    }
  } else if (e.ev === "destroyed") {
    const lifetime = wc.lifetimes.at(-1);
    if (lifetime && lifetime.endSeq === null) {
      lifetime.endSeq = seq;
    }
    if (beforeTake(wc, seq)) {
      endLive(wc, seq, DocumentLoss.ClosedBeforeApp);
    }
  } else if (e.ev === "detach" && beforeTake(wc, seq)) {
    wc.detaches.push(seq);
  }
}

function markDetaches(wc: Wc, events: readonly LedgerEvent[]): void {
  for (const seq of wc.detaches) {
    const after = events
      .slice(seq + 1)
      .find((e) => "wc" in e && e.wc === wc.id && e.ev !== "close");
    if (!(after?.ev === "destroyed" && after.wc === wc.id)) {
      mark(wc, seq, null, DocumentLoss.Detached);
    }
  }
}

function onTake(wc: Wc, e: LedgerEvent, seq: number): void {
  if (e.ev === "take_issued" && wc.takeIssued !== null) {
    wc.takeRepeatedSeq ??= seq;
  } else if (e.ev === "take_issued") {
    wc.takeIssued = e;
    wc.takeIssuedSeq = seq;
    wc.takenDoc = liveDoc(wc);
  } else if (wc.takeEnd === null) {
    wc.takeEnd = { ev: e, seq };
  }
}

function markRepeatedTake(wc: Wc): void {
  if (wc.takeRepeatedSeq !== null && wc.takenDoc) {
    wc.takenDoc.losses.add(DocumentLoss.TakeRepeated);
  }
}

function replay(events: readonly LedgerEvent[]): Map<number, Wc> {
  const wcs = new Map<number, Wc>();
  const get = (id: number) => {
    let wc = wcs.get(id);
    if (!wc) {
      wc = newWc(id);
      wcs.set(id, wc);
    }
    return wc;
  };
  events.forEach((e, seq) => {
    if (!("wc" in e)) {
      return;
    }
    const wc = get(e.wc);
    switch (e.ev) {
      case "attached":
        wc.attachedMs = e.ms;
        break;
      case "attach_failed":
        wc.attachFailed = true;
        break;
      case "acked":
        wc.ackMs = e.ms;
        break;
      case "start_failed":
        wc.startFailed = true;
        break;
      case "did_navigate":
        onNavigate(wc, e, seq);
        break;
      case "in_page": {
        const live = liveDoc(wc);
        if (live) {
          live.pageUrl = e.url;
        }
        break;
      }
      case "ctx_created":
        onContext(wc, e, seq);
        break;
      case "ctx_cleared": {
        const lt = lifetimeOf(wc, e.pid, seq);
        const lifetime = lt === null ? undefined : wc.lifetimes[lt];
        if (lifetime) {
          lifetime.intervals += 1;
        }
        break;
      }
      case "script":
        onScript(wc, e, seq);
        break;
      case "take_issued":
      case "take_result":
      case "take_timeout":
      case "take_failed":
        onTake(wc, e, seq);
        break;
      default:
        onLifecycle(wc, e, seq);
    }
  });
  return wcs;
}

type IntervalMap = Map<string, Doc | "precommit" | "unassigned">;

function mapIntervals(wc: Wc): IntervalMap {
  const groups = new Map<string, Ctx[]>();
  for (const c of wc.contexts.values()) {
    if (!isMainFrame(wc, c)) {
      continue;
    }
    const k = key(c.lifetime, c.interval);
    groups.set(k, [...(groups.get(k) ?? []), c]);
  }
  const out: IntervalMap = new Map();
  const claimed = new Map<Doc, number>();
  for (const [k, ctxs] of groups) {
    if (ctxs.every((c) => c.doc === null)) {
      out.set(k, "precommit");
      continue;
    }
    const defaults = ctxs.filter((c) => c.isDefault);
    const [only] = defaults;
    if (defaults.length !== 1 || only === undefined || only.doc === null) {
      out.set(k, "unassigned");
      lose(
        ctxs.flatMap((c) => (c.doc ? [c.doc] : [])),
        DocumentLoss.ContextUnassigned
      );
      continue;
    }
    out.set(k, only.doc);
    claimed.set(only.doc, (claimed.get(only.doc) ?? 0) + 1);
  }
  for (const doc of wc.docs) {
    const n = claimed.get(doc) ?? 0;
    if (n === 0) {
      doc.losses.add(DocumentLoss.CommitWithoutContext);
    } else if (n > 1) {
      doc.losses.add(DocumentLoss.ContextUnassigned);
    }
  }
  return out;
}

function scanIdentity(
  wc: Wc,
  intervals: IntervalMap,
  isBuildUrl: (url: string) => boolean
): void {
  for (const [k, s] of wc.scripts) {
    const lt = Number(k.split("|")[0]);
    const ctx = wc.contexts.get(key(lt, s.ctx));
    if (!ctx) {
      lose(docsFrom(wc, s.seq, lt), DocumentLoss.UnresolvedContext);
      continue;
    }
    if (!isMainFrame(wc, ctx) && isBuildUrl(s.url)) {
      const owner =
        ctx.doc ?? wc.docs.find((d) => d.lifetime === lt && d.seq > ctx.seq);
      if (owner) {
        owner.losses.add(DocumentLoss.SubframeBuildScript);
      }
    }
  }
  const first = wc.docs[0];
  for (const [k, mapped] of intervals) {
    if (mapped === "precommit" && Number(k.split("|")[0]) === 0 && first) {
      first.losses.add(DocumentLoss.PrecommitUnattributed);
    }
  }
}

function scanSharedProcess(wcs: Map<number, Wc>, endSeq: number): void {
  const spans = [...wcs.values()].flatMap((wc) =>
    wc.lifetimes.map((l) => ({
      wc,
      pid: l.pid,
      start: l.startSeq,
      end: l.endSeq ?? endSeq,
    }))
  );
  for (const a of spans) {
    for (const b of spans) {
      if (
        a.wc === b.wc ||
        a.pid !== b.pid ||
        a.start >= b.end ||
        b.start >= a.end
      ) {
        continue;
      }
      lose(
        docsFrom(a.wc, Math.max(a.start, b.start), null),
        DocumentLoss.SharedProcess
      );
    }
  }
}

type Resolved =
  | { kind: "taken" }
  | { kind: "other"; doc: Doc }
  | { kind: "lost" };

function resolveScript(
  wc: Wc,
  lt: number,
  script: RawTakeScript,
  taken: Doc,
  intervals: IntervalMap
): Resolved {
  const parsed = wc.scripts.get(key(lt, script.scriptId));
  if (!parsed || parsed.url !== script.url) {
    taken.losses.add(
      parsed
        ? DocumentLoss.ScriptIdentityConflict
        : DocumentLoss.UnattributedScript
    );
    return { kind: "lost" };
  }
  const ctx = wc.contexts.get(key(lt, parsed.ctx));
  if (!(ctx && isMainFrame(wc, ctx))) {
    return { kind: "lost" };
  }
  const mapped = intervals.get(key(lt, ctx.interval));
  if (mapped === taken) {
    return { kind: "taken" };
  }
  if (mapped === "precommit") {
    const ender = wc.docs.filter((d) => d.lifetime < lt).at(-1);
    return ender ? { kind: "other", doc: ender } : { kind: "lost" };
  }
  return mapped === undefined || mapped === "unassigned"
    ? { kind: "lost" }
    : { kind: "other", doc: mapped };
}

type TakeOutcome = {
  kept: JudgedDocument["scripts"];
  others: Map<Doc, RawTakeScript[]>;
  lostScripts: RawTakeScript[];
};

function takeIsBound(
  take: RawTake,
  launch: string,
  issuedSeq: number,
  result: EventOf<"take_result">
): boolean {
  const functions = take.result.reduce(
    (sum, script) => sum + script.functions.length,
    0
  );
  return (
    take.launch === launch &&
    take.takeSeq === issuedSeq &&
    take.result.length === result.scripts &&
    functions === result.functions
  );
}

function lifetimeAt(wc: Wc, seq: number): number {
  let at = -1;
  wc.lifetimes.forEach((l, i) => {
    if (l.startSeq <= seq) {
      at = i;
    }
  });
  return at;
}

function clearsBetween(
  events: readonly LedgerEvent[],
  wc: number,
  from: number,
  to: number
): boolean {
  for (let seq = from + 1; seq < to; seq += 1) {
    const e = events[seq];
    if (
      e &&
      "wc" in e &&
      e.wc === wc &&
      (e.ev === "ctx_cleared" || e.ev === "did_navigate" || e.ev === "gone")
    ) {
      return true;
    }
  }
  return false;
}

function judgeTake(
  wc: Wc,
  taken: Doc,
  take: RawTake | undefined,
  intervals: IntervalMap,
  input: JudgeInput
): TakeOutcome {
  const events = input.events;
  const out: TakeOutcome = { kept: [], others: new Map(), lostScripts: [] };
  const issued = wc.takeIssued;
  const issuedSeq = wc.takeIssuedSeq;
  const end = wc.takeEnd;
  if (
    issued === null ||
    issuedSeq === null ||
    end === null ||
    end.ev.ev !== "take_result" ||
    take === undefined ||
    !takeIsBound(take, input.launch, issuedSeq, end.ev)
  ) {
    taken.losses.add(
      end?.ev.ev === "take_timeout"
        ? DocumentLoss.TakeTimeout
        : DocumentLoss.TakeFailed
    );
    return out;
  }
  if (taken.endSeq !== null && taken.endSeq > end.seq) {
    taken.endSeq = null;
    taken.end = null;
  }
  const lt = lifetimeAt(wc, issuedSeq);
  const pid = wc.lifetimes[lt]?.pid;
  if (end.ev.pid !== pid) {
    taken.losses.add(DocumentLoss.TakeRacedNavigation);
    taken.end = null;
    out.lostScripts.push(...take.result);
    return out;
  }
  if (
    taken.lifetime !== lt ||
    issued.pid !== pid ||
    end.ev.pid !== pid ||
    take.pid !== pid ||
    taken.endSeq !== null ||
    clearsBetween(events, wc.id, issuedSeq, end.seq)
  ) {
    taken.losses.add(DocumentLoss.TakeRacedNavigation);
  }
  for (const script of take.result) {
    const r = resolveScript(wc, lt, script, taken, intervals);
    if (r.kind === "taken") {
      out.kept.push({
        ...script,
        sha256: wc.scripts.get(key(lt, script.scriptId))?.hash ?? null,
      });
    } else if (r.kind === "other") {
      out.others.set(r.doc, [...(out.others.get(r.doc) ?? []), script]);
    } else {
      out.lostScripts.push(script);
    }
  }
  return out;
}

function reasonOf(doc: Doc): DocumentLoss | null {
  if (doc.end) {
    doc.losses.add(doc.end);
  }
  return PRECEDENCE.find((r) => doc.losses.has(r)) ?? null;
}

function wideLosses(wc: Wc, flush: FlushMarker | null): void {
  if (wc.attachFailed) {
    lose(wc.docs, DocumentLoss.AttachFailed);
  }
  const late =
    wc.ackMs !== null &&
    wc.firstCommitMs !== null &&
    wc.ackMs - wc.firstCommitMs > START_CAP_MS;
  if (!wc.attachFailed && (wc.startFailed || wc.ackMs === null || late)) {
    lose(wc.docs, DocumentLoss.StartFailed);
  }
  if (flush === null) {
    lose(wc.docs, DocumentLoss.FlushNotRun);
  }
  const issued = wc.takeIssuedSeq;
  if (issued !== null) {
    lose(
      wc.docs.filter((d) => d.seq > issued),
      DocumentLoss.CommittedAfterTake
    );
  }
}

export function judgeLaunch(input: JudgeInput): Judgement | null {
  const starts = input.events.filter((e) => e.ev === "preload_start");
  const [start] = starts;
  if (
    starts.length !== 1 ||
    start === undefined ||
    start.launch !== input.launch ||
    input.events[0] !== start
  ) {
    return null;
  }
  if (input.flush !== null && input.flush.launch !== input.launch) {
    return null;
  }
  if (!logComplete(input)) {
    return null;
  }
  const wcs = replay(input.events);
  if (
    [...wcs.values()].some(
      (wc) =>
        wc.docs.length === 0 &&
        (wc.takeIssued !== null || hasBuildScript(wc, input))
    )
  ) {
    return null;
  }
  const out: Judgement = {
    mainPid: start.pid,
    documents: [],
    leftovers: [],
    notKept: { app: 0, other: 0 },
    leftoverOther: 0,
  };
  scanSharedProcess(wcs, input.events.length);
  for (const wc of [...wcs.values()].sort((x, y) => x.id - y.id)) {
    judgeWebContents(wc, input, out);
  }
  return out;
}

function judgeWebContents(wc: Wc, input: JudgeInput, out: Judgement): void {
  const count = (script: RawTakeScript) => {
    const app = input.isBuildUrl(script.url) || script.url.startsWith("app://");
    out.notKept[app ? "app" : "other"] += 1;
  };
  markDetaches(wc, input.events);
  markRepeatedTake(wc);
  for (const m of wc.marks) {
    lose(docsFrom(wc, m.seq, m.lifetime), m.reason);
  }
  const intervals = mapIntervals(wc);
  scanIdentity(wc, intervals, input.isBuildUrl);
  wideLosses(wc, input.flush);
  const taken = input.flush === null ? null : wc.takenDoc;
  const outcome = taken
    ? judgeTake(wc, taken, input.takes.get(wc.id), intervals, input)
    : { kept: [], others: new Map<Doc, RawTakeScript[]>(), lostScripts: [] };
  const live = liveDoc(wc);
  if (input.flush !== null && taken === null && live) {
    live.losses.add(DocumentLoss.TakeFailed);
  }
  pushDocuments(wc, taken, outcome, out, {
    count,
    isApp: (url) => input.isBuildUrl(url) || url.startsWith("app://"),
  });
  outcome.lostScripts.forEach(count);
}

function pushDocuments(
  wc: Wc,
  taken: Doc | null,
  outcome: TakeOutcome,
  out: Judgement,
  classify: {
    count: (script: RawTakeScript) => void;
    isApp: (url: string) => boolean;
  }
): void {
  for (const doc of wc.docs) {
    const reason = reasonOf(doc);
    const written = reason === null && doc === taken;
    out.documents.push({
      window: wc.id,
      document: doc.k,
      url: doc.url,
      pageUrl: doc.pageUrl,
      reason: written ? null : (reason ?? DocumentLoss.TakeFailed),
      scripts: written ? outcome.kept : [],
    });
    const dropped = [...(outcome.others.get(doc) ?? [])];
    if (doc === taken && !written && doc.endSeq !== null) {
      dropped.push(...outcome.kept);
    } else if (doc === taken && !written) {
      outcome.kept.forEach(classify.count);
    }
    if (dropped.length > 0) {
      out.leftovers.push({
        window: wc.id,
        document: doc.k,
        scripts: dropped.length,
      });
      out.leftoverOther += dropped.filter(
        (script) => !classify.isApp(script.url)
      ).length;
    }
  }
}

function isMainFrame(wc: Wc, ctx: Ctx): boolean {
  return wc.mainFrameId === null || ctx.frameId === wc.mainFrameId;
}

function logComplete(input: JudgeInput): boolean {
  const end = input.end;
  if (end === null || end.launch !== input.launch || end.writeFailed) {
    return false;
  }
  if (!input.events.every((e, i) => e.seq === i)) {
    return false;
  }
  return (
    end.lastSeq === input.events.length - 1 &&
    !input.events.some((e) => e.ev === "track_failed")
  );
}

function hasBuildScript(wc: Wc, input: JudgeInput): boolean {
  return input.events.some(
    (e) => e.ev === "script" && e.wc === wc.id && input.isBuildUrl(e.url)
  );
}
