import { z } from "zod";

const startSchema = z.object({
  k: z.literal("start"),
  pid: z.number().int().positive(),
  timeOrigin: z.number(),
  scenario: z.string(),
  nodeOptions: z.string().nullable(),
});
const windowSchema = z.object({
  k: z.literal("window"),
  role: z.string(),
  wc: z.number().int(),
});
const commitSchema = z.object({
  k: z.literal("commit"),
  wc: z.number().int(),
  index: z.number().int(),
  url: z.string(),
  t: z.number(),
});
const docSchema = z.object({
  k: z.literal("doc"),
  wc: z.number().int(),
  nonce: z.string(),
  top: z.boolean(),
  href: z.string(),
  index: z.number().int(),
  t: z.number(),
});
const rendererWitnessSchema = z.object({
  k: z.literal("w"),
  src: z.literal("renderer"),
  wc: z.number().int(),
  nonce: z.string(),
  name: z.string(),
  n: z.number().int(),
  t: z.number(),
  index: z.number().int(),
});
const mainWitnessSchema = z.object({
  k: z.literal("w"),
  src: z.literal("main"),
  name: z.string(),
  n: z.number().int(),
  t: z.number(),
});
const noteSchema = z.object({
  k: z.literal("note"),
  what: z.string(),
  pid: z.number().int().nullable().optional(),
  threadId: z.number().int().optional(),
  code: z.number().int().nullable().optional(),
  stdout: z.string().optional(),
  nodeOptions: z.string().nullable().optional(),
  nestedNodeOptions: z.string().nullable().optional(),
});
const otherSchema = z
  .object({
    k: z.enum([
      "gone",
      "destroyed",
      "ready",
      "navigation_denied",
      "open_denied",
      "load_failed",
      "navigation_during_take",
      "close_prevented",
    ]),
  })
  .passthrough();

const entrySchema = z.union([
  startSchema,
  windowSchema,
  commitSchema,
  docSchema,
  rendererWitnessSchema,
  mainWitnessSchema,
  noteSchema,
  otherSchema,
]);

export type WitnessEntry = z.infer<typeof entrySchema>;
export type RendererWitness = z.infer<typeof rendererWitnessSchema>;
export type MainWitness = z.infer<typeof mainWitnessSchema>;
export type CommitWitness = z.infer<typeof commitSchema>;
export type DocWitness = z.infer<typeof docSchema>;
export type StartWitness = z.infer<typeof startSchema>;
export type NoteWitness = z.infer<typeof noteSchema>;

export function parseWitnessLog(text: string): WitnessEntry[] {
  return text
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line, i) => {
      const parsed = entrySchema.safeParse(JSON.parse(line));
      if (!parsed.success) {
        throw new Error(
          `witness line ${i + 1} is not a known entry: ${line.slice(0, 200)}`
        );
      }
      return parsed.data;
    });
}

export const isStart = (e: WitnessEntry): e is StartWitness => e.k === "start";
export const isCommit = (e: WitnessEntry): e is CommitWitness =>
  e.k === "commit";
export const isDoc = (e: WitnessEntry): e is DocWitness => e.k === "doc";
export const isNote = (e: WitnessEntry): e is NoteWitness => e.k === "note";
export const isRendererWitness = (e: WitnessEntry): e is RendererWitness =>
  e.k === "w" && "src" in e && e.src === "renderer";
export const isMainWitness = (e: WitnessEntry): e is MainWitness =>
  e.k === "w" && "src" in e && e.src === "main";
export const isWindow = (e: WitnessEntry): e is z.infer<typeof windowSchema> =>
  e.k === "window";
