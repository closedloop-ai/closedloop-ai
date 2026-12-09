// gardener-support: test and story data, not shipped
import type { RichTextEditorProps } from "@repo/rich-text";

export function RichTextEditorStub({
  ariaLabel,
  onChange,
  placeholder,
  readOnly,
  value,
}: Readonly<RichTextEditorProps>) {
  return (
    <textarea
      aria-label={ariaLabel}
      onChange={(event) => onChange(event.target.value)}
      placeholder={placeholder}
      readOnly={readOnly}
      value={value}
    />
  );
}
