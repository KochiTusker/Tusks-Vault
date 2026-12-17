// Reading a YAML frontmatter fence: the one small reader the folder source
// (doc-frontmatter.ts) and the Obsidian source (obsidian/note.ts) share.
//
// Deliberately hand-rolled rather than a YAML dependency: lore needs a few
// shapes (scalar, quoted scalar, inline list) from top-level keys, and a real
// YAML parser would throw on a fence a person edited by hand. A malformed
// fence must cost a document its metadata, never its prose.
//
// Two real differences between the sources stay, each pinned by its own
// tests, until they are decided rather than drifted into:
//   - blanks after the closing `---`: the folder source takes them (and the
//     line break) with the fence, the Obsidian source leaves them at the
//     start of the body. That matters only when the closing line goes on,
//     e.g. `--- > [!note]`, where the leading blank stops the Obsidian
//     callout rule from matching.
//   - inline-list quotes: the folder source groups on `"` and `'`, the
//     Obsidian source on `"` only and then unquotes each item.
//
// READ-ONLY: the Obsidian reader parses notes through this
// (obsidian/readonly-guard.test.ts scans this file too).

// Groups: 1 the frontmatter, 2 blanks after the closing `---`, 3 its line break.
const FENCE_RE = /^---\r?\n([\s\S]*?)\r?\n---([ \t]*)(\r?\n?)/;

/** What happens to blanks after the closing `---` (see the header). */
export type ClosingBlanks = "with-fence" | "in-body";

export interface SplitDocument {
  /** Frontmatter body, without the fences. Empty when there was none. */
  frontmatter: string;
  /** The document minus its fence. Offsets used everywhere downstream are
   *  relative to THIS, not to the file. */
  body: string;
  /** Whether the text opened with a fence at all. */
  fenced: boolean;
}

/** A leading frontmatter fence split from the text after it. */
export function splitFrontmatter(text: string, blanks: ClosingBlanks = "with-fence"): SplitDocument {
  const m = text.match(FENCE_RE);
  if (!m) return { frontmatter: "", body: text, fenced: false };
  // Left in the body, the blanks keep their line break with them too: the
  // fence then ends right after `---`.
  const end = blanks === "in-body" && m[2] ? m[0].length - m[2].length - m[3].length : m[0].length;
  return { frontmatter: m[1], body: text.slice(end), fenced: true };
}

/** `key: value` on one line: the key and the trimmed-at-start value, or null. */
export const KEY_LINE_RE = /^([A-Za-z_][\w-]*):[ \t]*(.*)$/;

/** One layer of matching `"…"` or `'…'` removed; the text trimmed either way. */
export function unquote(raw: string): string {
  const t = raw.trim();
  if (t.length >= 2 && ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'")))) {
    return t.slice(1, -1);
  }
  return t;
}

/**
 * `[a, "b, c"]` → `["a", "b, c"]`: the trimmed, non-empty items of an inline
 * list. A comma inside a pair of `quoteChars` does not split, and the quote
 * characters themselves are dropped. Empty for `[]` or a value that is not a
 * list.
 */
export function inlineListItems(raw: string, quoteChars: '"' | `"'`): string[] {
  const t = raw.trim();
  if (!t.startsWith("[") || !t.endsWith("]")) return [];
  const inner = t.slice(1, -1).trim();
  if (!inner) return [];
  const out: string[] = [];
  let buf = "";
  let quoted = false;
  for (const c of inner) {
    if (quoteChars.includes(c)) {
      quoted = !quoted;
      continue;
    }
    if (c === "," && !quoted) {
      const v = buf.trim();
      if (v) out.push(v);
      buf = "";
      continue;
    }
    buf += c;
  }
  const tail = buf.trim();
  if (tail) out.push(tail);
  return out;
}
