export type SessionSpan = {
  first: string;
  last: string;
  startMs?: number;
  endMs?: number;
};

export type SessionMarker = {
  kind: "commit" | "pr" | "fail" | "frust" | "prompt";
  x: number;
  t: string;
  label: string;
  tl: number;
  illustrative?: boolean;
};

export type SessionThrottle = {
  x0: number;
  t0: string;
  t1: string;
  durMin: number;
  tl: number;
};

export type SessionPhase = {
  key: string;
  label: string;
  dur: string;
  cost: string;
  cOut: number;
  cCache: number;
  cIn: number;
};

export type PhaseIterations = Record<string, number>;

export type PhaseLoopback = {
  from: string;
  to: string;
  label: string;
  depth: number;
};
