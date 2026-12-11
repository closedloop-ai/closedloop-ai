import { z } from "zod";

export const RendererLoadFailureSource = {
  DidFailLoad: "did_fail_load",
  PreloadError: "preload_error",
} as const;

export type RendererLoadFailureSource =
  (typeof RendererLoadFailureSource)[keyof typeof RendererLoadFailureSource];

export const RENDERER_LOAD_FAILURE_SOURCE = z.enum(
  Object.values(RendererLoadFailureSource)
);
