export function downloadAsMarkdown(content: string, filename: string): void {
  const blob = new Blob([content], { type: "text/markdown" });
  downloadBlob(blob, filename.endsWith(".md") ? filename : `${filename}.md`);
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = globalThis.document.createElement("a");
  try {
    a.href = url;
    a.download = filename;
    globalThis.document.body.appendChild(a);
    a.click();
  } finally {
    a.remove();
    URL.revokeObjectURL(url);
  }
}
