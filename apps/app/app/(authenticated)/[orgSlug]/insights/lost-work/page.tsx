import type { Metadata } from "next";
import { LostWorkPageClient } from "./page-client";

export function generateMetadata(): Metadata {
  return {
    title: "Lost work",
    description:
      "Wall-clock lost to sessions that produced no artifact, split by whether the cause was the platform or the run",
  };
}

export default function LostWorkPage() {
  return <LostWorkPageClient />;
}
