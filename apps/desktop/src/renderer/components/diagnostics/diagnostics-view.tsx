import { DiagnosticsLegacyBody } from "./diagnostics-legacy-body";

export function DiagnosticsView({
  isActive = true,
}: Readonly<{ isActive?: boolean }>) {
  return <DiagnosticsLegacyBody isActive={isActive} />;
}
