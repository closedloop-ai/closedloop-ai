export type ActivityBucket = {
  key?: string;
  label: string;
  cIn: number;
  cOut: number;
  cCache: number;
  total: number;
  toolStart: number;
  tl0: number | null;
  byModel: Record<string, { cIn: number; cOut: number; cCache: number }>;
  binStartMs?: number;
  binEndMs?: number;
};
