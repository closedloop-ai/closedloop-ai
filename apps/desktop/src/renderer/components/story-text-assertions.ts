const TEXT_POLL_ATTEMPTS = 40;
const TEXT_POLL_INTERVAL_MS = 25;

export async function waitForText(
  root: HTMLElement,
  text: string
): Promise<void> {
  for (let attempt = 0; attempt < TEXT_POLL_ATTEMPTS; attempt++) {
    if (root.textContent?.includes(text)) {
      return;
    }
    await new Promise((resolve) => {
      setTimeout(resolve, TEXT_POLL_INTERVAL_MS);
    });
  }
  throw new Error(`"${text}" never appeared in this story canvas`);
}

export function assertTextAbsent(root: HTMLElement, text: string): void {
  if (root.textContent?.includes(text)) {
    throw new Error(`"${text}" must not appear in this story canvas`);
  }
}

export function assertButtonPresent(root: HTMLElement, name: string): void {
  const match = Array.from(root.querySelectorAll("button")).find(
    (element) => element.textContent?.trim() === name
  );
  if (!match) {
    throw new Error(`No button labelled "${name}" in this story canvas`);
  }
}
