"use client";

import { useFrontendCaptureGate } from "./use-frontend-capture-gate";

export function FrontendCaptureController() {
  useFrontendCaptureGate();

  return null;
}
