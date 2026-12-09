export function progressFillWidth(bar: HTMLElement): string | undefined {
  return (bar.firstElementChild as HTMLElement | null)?.style.width;
}
