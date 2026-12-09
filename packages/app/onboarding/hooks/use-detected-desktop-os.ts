"use client";

import { useEffect, useState } from "react";
import type { DetectedPlatform } from "../lib/desktop-platform-availability";
import { detectDesktopOs } from "../lib/desktop-platform-availability";

export function useDetectedDesktopOs(): DetectedPlatform | null {
  const [detectedOs, setDetectedOs] = useState<DetectedPlatform | null>(null);

  useEffect(() => {
    setDetectedOs(detectDesktopOs());
  }, []);

  return detectedOs;
}
