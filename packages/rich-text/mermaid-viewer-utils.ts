import DOMPurify from "isomorphic-dompurify";

export const MIN_SCALE = 0.1;
export const MAX_SCALE = 5;
export const ZOOM_FACTOR = 0.15;
export const INLINE_HEIGHT = 450;

export const RE_VIEWBOX = /viewBox="([^"]*)"/;
export const RE_WHITESPACE_COMMA = /[\s,]+/;
export const RE_WIDTH_ATTR = /\bwidth="[^"]*"/;
export const RE_HEIGHT_ATTR = /\bheight="[^"]*"/;
export const RE_MAX_WIDTH_STYLE = /max-width:\s*[^;}"]+;?/g;

export type Transform = {
  scale: number;
  x: number;
  y: number;
};

export type SvgDimensions = {
  width: number;
  height: number;
};

export type ContentBBox = {
  x: number;
  y: number;
  width: number;
  height: number;
};

const FORBIDDEN_LABEL_TAGS = [
  "img",
  "image",
  "video",
  "audio",
  "source",
  "track",
  "picture",
  "iframe",
  "object",
  "embed",
  "form",
  "input",
  "button",
  "textarea",
  "select",
  "option",
  "a",
  "link",
  "base",
  "meta",
];

const FORBIDDEN_RESOURCE_ATTRS = [
  "srcset",
  "poster",
  "background",
  "ping",
  "formaction",
  "action",
];

const RE_CSS_EXTERNAL_URL = /url\(\s*["']?(?!#)/i;
const RE_STYLE_EXTERNAL_RESOURCE =
  /@import[^;]*;?|url\(\s*["']?(?!#)[^)]*\)?/gi;

DOMPurify.addHook("uponSanitizeAttribute", (_node, data) => {
  if (data.attrName === "style" && RE_CSS_EXTERNAL_URL.test(data.attrValue)) {
    data.keepAttr = false;
  }
});

DOMPurify.addHook("uponSanitizeElement", (node, data) => {
  if (data.tagName === "style" && node.textContent) {
    node.textContent = node.textContent.replace(RE_STYLE_EXTERNAL_RESOURCE, "");
  }
});

export function sanitizeSvg(svgString: string): string {
  return DOMPurify.sanitize(svgString, {
    USE_PROFILES: { svg: true, svgFilters: true, html: true },
    ADD_TAGS: ["foreignObject"],
    HTML_INTEGRATION_POINTS: { "annotation-xml": true, foreignobject: true },
    FORBID_TAGS: FORBIDDEN_LABEL_TAGS,
    FORBID_ATTR: FORBIDDEN_RESOURCE_ATTRS,
  });
}

export function prepareSvg(svgString: string): {
  html: string;
  dims: SvgDimensions | null;
} {
  const sanitized = sanitizeSvg(svgString);
  const viewBoxMatch = RE_VIEWBOX.exec(sanitized);
  if (!viewBoxMatch) {
    return { html: sanitized, dims: null };
  }
  const parts = viewBoxMatch[1].split(RE_WHITESPACE_COMMA);
  if (parts.length < 4) {
    return { html: sanitized, dims: null };
  }
  const width = Number.parseFloat(parts[2]);
  const height = Number.parseFloat(parts[3]);
  if (!(width > 0 && height > 0)) {
    return { html: sanitized, dims: null };
  }

  let processed = sanitized;
  const svgTagEnd = processed.indexOf(">");
  const svgTag = processed.slice(0, svgTagEnd);

  if (RE_WIDTH_ATTR.test(svgTag)) {
    processed = processed.replace(RE_WIDTH_ATTR, `width="${width}"`);
  } else {
    processed = processed.replace("<svg", `<svg width="${width}"`);
  }
  if (RE_HEIGHT_ATTR.test(svgTag)) {
    processed = processed.replace(RE_HEIGHT_ATTR, `height="${height}"`);
  } else {
    processed = processed.replace("<svg", `<svg height="${height}"`);
  }
  processed = processed.replaceAll(RE_MAX_WIDTH_STYLE, "");

  return { html: processed, dims: { width, height } };
}

export function cropSvgToBBox(svgString: string, bbox: ContentBBox): string {
  return svgString
    .replace(
      RE_VIEWBOX,
      `viewBox="${bbox.x} ${bbox.y} ${bbox.width} ${bbox.height}"`
    )
    .replace(RE_WIDTH_ATTR, `width="${bbox.width}"`)
    .replace(RE_HEIGHT_ATTR, `height="${bbox.height}"`);
}

export function computeFitTransform(
  dims: SvgDimensions,
  containerWidth: number,
  containerHeight: number
): Transform {
  const scaleX = containerWidth / dims.width;
  const scaleY = containerHeight / dims.height;
  const fitScale = Math.min(scaleX, scaleY, 1) * 0.92;

  if (fitScale < 0.15) {
    const widthFit = Math.min(scaleX, 1) * 0.92;
    return {
      scale: widthFit,
      x: (containerWidth - dims.width * widthFit) / 2,
      y: 16,
    };
  }

  return {
    scale: fitScale,
    x: (containerWidth - dims.width * fitScale) / 2,
    y: (containerHeight - dims.height * fitScale) / 2,
  };
}

export function zoomAtPoint(
  current: Transform,
  newScale: number,
  cx: number,
  cy: number
): Transform {
  const clamped = Math.min(Math.max(newScale, MIN_SCALE), MAX_SCALE);
  const ratio = clamped / current.scale;
  return {
    scale: clamped,
    x: cx - (cx - current.x) * ratio,
    y: cy - (cy - current.y) * ratio,
  };
}

export function centerOnSvgPoint(
  current: Transform,
  svgX: number,
  svgY: number,
  containerWidth: number,
  containerHeight: number
): Transform {
  return {
    ...current,
    x: containerWidth / 2 - svgX * current.scale,
    y: containerHeight / 2 - svgY * current.scale,
  };
}

export function fitNodeLabels(root: HTMLElement): void {
  const foreignObjects = root.querySelectorAll("foreignObject");
  for (const fo of foreignObjects) {
    const div = fo.querySelector("div");
    if (!div) {
      continue;
    }
    const foHeight = Number.parseFloat(fo.getAttribute("height") || "0");
    if (foHeight <= 0) {
      continue;
    }
    if (div.style.fontSize) {
      continue;
    }
    const contentHeight = div.scrollHeight;
    if (contentHeight > foHeight) {
      const ratio = foHeight / contentHeight;
      const base = Number.parseFloat(getComputedStyle(div).fontSize) || 16;
      div.style.fontSize = `${Math.max(6, base * ratio * 0.9)}px`;
    }
  }
}

export function encodeSvgToBase64(svgString: string): string {
  const bytes = new TextEncoder().encode(svgString);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function exportSvg(svgString: string, filename: string): void {
  const blob = new Blob([svgString], { type: "image/svg+xml;charset=utf-8" });
  downloadBlob(blob, filename);
}

export async function exportPng(
  svgString: string,
  width: number,
  height: number,
  filename: string
): Promise<void> {
  const dataUrl = `data:image/svg+xml;base64,${encodeSvgToBase64(svgString)}`;
  const img = new Image();
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error("Failed to load SVG"));
    img.src = dataUrl;
  });
  const scale = 2;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Failed to get canvas context");
  }
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(scale, scale);
  ctx.drawImage(img, 0, 0, width, height);
  const pngBlob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, "image/png");
  });
  if (pngBlob) {
    downloadBlob(pngBlob, filename);
  }
}
