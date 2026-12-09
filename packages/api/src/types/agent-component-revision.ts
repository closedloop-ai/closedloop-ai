import { z } from "zod";
import { SYNCED_COMPONENT_CONTENT_MAX_CHARS } from "./synced-component-content.ts";

const NON_WHITESPACE_RE = /\S/;

export const createAgentComponentRevisionRequestSchema = z.object({
  content: z
    .string()
    .max(SYNCED_COMPONENT_CONTENT_MAX_CHARS)
    .regex(NON_WHITESPACE_RE),
  forkedFromHash: z.string().min(1).max(128),
});

export type CreateAgentComponentRevisionRequest = z.infer<
  typeof createAgentComponentRevisionRequestSchema
>;

export const createAgentComponentRevisionResponseSchema = z.object({
  hash: z.string().min(1),
});

export type CreateAgentComponentRevisionResponse = z.infer<
  typeof createAgentComponentRevisionResponseSchema
>;
