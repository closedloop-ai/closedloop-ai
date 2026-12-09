export const meta = (o: Record<string, unknown>) => JSON.stringify(o);

export const tokenRecord = (v: string) => ({
  timestamp: v,
  model: "m",
  input: 1,
  output: 1,
});

export const SYNCED_TOKEN_EVENTS = true;

export const NO_TOKEN_EVENTS = false;
