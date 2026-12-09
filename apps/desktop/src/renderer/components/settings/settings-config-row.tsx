export function ConfigRow({
  label,
  value,
  mono,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div className="flex items-center gap-3 text-sm">
      <span className="w-24 shrink-0 text-[var(--muted-foreground)]">
        {label}
      </span>
      <span className={`truncate ${mono ? "font-mono" : ""}`}>
        {value || "—"}
      </span>
    </div>
  );
}
