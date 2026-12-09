export function openDownloadUrl(downloadUrl: string): void {
  const page = globalThis.window;
  if (page === undefined) {
    return;
  }
  const link = page.document.createElement("a");
  link.href = downloadUrl;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  page.document.body.appendChild(link);
  link.click();
  page.document.body.removeChild(link);
}
