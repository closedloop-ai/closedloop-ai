
const GRID_TRACK_WHITESPACE_PATTERN = /\s/;

const TRACK_MIN_PX_PATTERN = /(\d+(?:\.\d+)?)px/;

const BARE_PX_TRACK_PATTERN = /^(\d+(?:\.\d+)?)px$/;

const MINMAX_PX_MIN_TRACK_PATTERN = /^minmax\(\s*(\d+(?:\.\d+)?)px\s*,/;

const MIN_FOLDABLE_TRACK_COUNT = 2;

/** Split on whitespace between tracks, including tracks with nested CSS functions. */
export function splitGridTracks(template: string): string[] {
  const tracks: string[] = [];
  let start = 0;
  let depth = 0;
  for (let index = 0; index < template.length; index += 1) {
    const character = template.charAt(index);
    if (character === "(") {
      depth += 1;
    } else if (character === ")") {
      depth = Math.max(0, depth - 1);
    } else if (depth === 0 && GRID_TRACK_WHITESPACE_PATTERN.test(character)) {
      if (start < index) {
        tracks.push(template.slice(start, index));
      }
      start = index + 1;
    }
  }
  if (start < template.length) {
    tracks.push(template.slice(start));
  }
  return tracks;
}

export function parseGridTrackMinWidthsPx(template: string): number[] | null {
  const tracks = splitGridTracks(template);
  if (tracks.length === 0) {
    return null;
  }
  const widths: number[] = [];
  for (const track of tracks) {
    const width = readTrackMinPxWidth(track);
    if (width === null) {
      return null;
    }
    widths.push(width);
  }
  return widths;
}

export function measureWholeColumnFold(
  trackWidthsPx: readonly number[],
  containerWidthPx: number
): { fittedCount: number; leftoverPx: number } {
  let fittedCount = 0;
  let consumed = 0;
  for (const width of trackWidthsPx) {
    if (consumed + width > containerWidthPx) {
      break;
    }
    consumed += width;
    fittedCount += 1;
  }
  return { fittedCount, leftoverPx: containerWidthPx - consumed };
}

export function fitGridTemplateToWholeColumns(
  template: string,
  containerWidthPx: number,
  growTrackIndex = 0
): string {
  if (!Number.isFinite(containerWidthPx) || containerWidthPx <= 0) {
    return template;
  }
  const trackWidthsPx = parseGridTrackMinWidthsPx(template);
  if (!trackWidthsPx || trackWidthsPx.length < MIN_FOLDABLE_TRACK_COUNT) {
    return template;
  }
  const totalPx = trackWidthsPx.reduce((total, width) => total + width, 0);
  if (totalPx <= containerWidthPx) {
    return template;
  }
  const { fittedCount, leftoverPx } = measureWholeColumnFold(
    trackWidthsPx,
    containerWidthPx
  );
  if (fittedCount === 0 || leftoverPx <= 0) {
    return template;
  }
  if (
    !Number.isInteger(growTrackIndex) ||
    growTrackIndex < 0 ||
    growTrackIndex >= fittedCount
  ) {
    return template;
  }
  return growTrack(
    template,
    growTrackIndex,
    trackWidthsPx[growTrackIndex] + leftoverPx
  );
}

function growTrack(template: string, index: number, widthPx: number): string {
  return splitGridTracks(template)
    .map((track, position) =>
      position === index
        ? track.replace(TRACK_MIN_PX_PATTERN, `${Math.floor(widthPx)}px`)
        : track
    )
    .join(" ");
}

function readTrackMinPxWidth(track: string): number | null {
  const bare = track.match(BARE_PX_TRACK_PATTERN);
  if (bare) {
    return Number(bare[1]);
  }
  const minmaxPxMin = track.match(MINMAX_PX_MIN_TRACK_PATTERN);
  if (minmaxPxMin) {
    return Number(minmaxPxMin[1]);
  }
  return null;
}
