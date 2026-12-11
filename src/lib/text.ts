const ENTITIES: Record<string, string> = {
  nbsp: " ",
  thinsp: " ",
  ensp: " ",
  emsp: " ",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  hellip: "…",
  ndash: "–",
  mdash: "—",
};

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/**
 * Turn Sefaria's HTML-flavoured text into plain text: footnotes (marker + body) are dropped, `<br>` becomes a
 * line break, all other tags are removed, entities are decoded and whitespace is normalised. Hebrew niqqud and
 * cantillation marks are kept.
 */
export function stripHtml(html: string): string {
  return decodeEntities(
    html
      .replace(/<sup[^>]*class="[^"]*footnote-marker[^"]*"[^>]*>.*?<\/sup>/gis, "")
      .replace(/<i[^>]*class="[^"]*footnote[^"]*"[^>]*>.*?<\/i>/gis, "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<[^>]+>/g, ""),
  )
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Like stripHtml, but keeps search-hit highlighting as markdown bold (`<b>x</b>` → `**x**`). */
export function highlightToMarkdown(html: string): string {
  return stripHtml(html.replace(/<\/?b>/gi, "\u0001")).replace(/\u0001([^\u0001]*)\u0001/g, "**$1**").replace(/\u0001/g, "");
}

export function clip(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, Math.max(0, max - 1)).trimEnd()}…` : s;
}

/** Flatten Sefaria's nested text arrays (and, for complex texts, objects) into a flat list of strings. */
export function flattenText(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(flattenText);
  if (value && typeof value === "object") return Object.values(value).flatMap(flattenText);
  return [];
}

export const depthOf = (value: unknown): number => (Array.isArray(value) ? 1 + Math.max(0, ...value.map(depthOf)) : 0);
