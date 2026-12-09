import type { Metadata } from "next";
import { TokenOpsWastePageClient } from "./page-client";

export function generateMetadata(): Metadata {
  return {
    title: "TokenOps waste",
    description:
      "Session cost split by outcome, the recoverable share of the failed cost, and how the models fit the work",
  };
}

export default function TokenOpsWasteRoutePage() {
  return <TokenOpsWastePageClient />;
}
