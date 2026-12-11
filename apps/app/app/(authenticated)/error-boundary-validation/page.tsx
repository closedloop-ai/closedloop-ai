import { notFound } from "next/navigation";
import { env } from "@/env";
import { ErrorBoundaryValidationTrigger } from "./error-boundary-validation-trigger";

export const dynamic = "force-dynamic";

export default function ErrorBoundaryValidationPage() {
  if (env.ERROR_BOUNDARY_VALIDATION_ROUTE_ENABLED !== "true") {
    notFound();
  }

  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 p-6">
      <h1 className="font-semibold text-lg">Error boundary validation</h1>
      <ErrorBoundaryValidationTrigger />
    </div>
  );
}
