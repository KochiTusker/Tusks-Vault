// Pure helpers for the behaviour harness: make a recording comparable across
// runs and machines, compare two recordings, and judge a live reply. No I/O
// here, so scripts/behaviour/lib.test.mjs can pin every rule.

/** Keys whose values change on every run and say nothing about behaviour. */
const VOLATILE_KEYS = new Set([
  "createdAt",
  "updatedAt",
  "timestamp",
  "builtAt",
  "uptimeMs",
  "startedAt",
  "lastSeenAt",
  "pairedAt",
  "expiresAt",
  "costUsd",
]);

const ISO_TIME = /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z\b/g;
const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
/** The per-request fence around the asker's words (server/features/prompt-text/services/sanitize.ts): a
 *  fresh random token every question, by design. */
const FENCE = /<<<ASKER-[0-9a-f]+>>>/g;
/** Ids made from the clock (Date.now()), as lore gaps use. */
const EPOCH_MS = /\b1[6-9]\d{11}\b/g;

/**
 * Replace what differs between two honest runs: the sandbox and repo paths,
 * the ports, times, generated ids. `subs` maps a literal (a temp path, a port)
 * to the placeholder that stands for it. Paths are matched in both slash
 * styles, and doubled backslashes as JSON writes them, so a Windows run and a
 * Linux run normalise to the same text.
 */
export function normalise(value, subs = {}) {
  const pairs = [];
  for (const [literal, placeholder] of Object.entries(subs)) {
    if (!literal) continue;
    const variants = new Set([literal, literal.replaceAll("\\", "/"), literal.replaceAll("\\", "\\\\")]);
    for (const v of variants) pairs.push([v, placeholder]);
  }
  pairs.sort((a, b) => b[0].length - a[0].length);

  const text = (s) => {
    let out = s;
    for (const [v, p] of pairs) out = out.split(v).join(p);
    // Path separators after a placeholder, so "<LORE>\\a\\b" reads "<LORE>/a/b".
    out = out.replace(/(<[A-Z_]+>)((?:\\\\|\\|\/)[^\s"'`)\]]*)/g, (_, ph, rest) => ph + rest.replace(/\\\\|\\/g, "/"));
    return out
      .replace(ISO_TIME, "<TIME>")
      .replace(UUID, "<UUID>")
      .replace(FENCE, "<<<ASKER-<NONCE>>>>")
      .replace(EPOCH_MS, "<EPOCH>");
  };

  const walk = (v) => {
    if (typeof v === "string") return text(v);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") {
      const out = {};
      for (const k of Object.keys(v).sort()) out[k] = VOLATILE_KEYS.has(k) ? "<VOLATILE>" : walk(v[k]);
      return out;
    }
    return v;
  };
  return walk(value);
}

/** Every path at which two JSON values differ, with both sides. */
export function diff(a, b, at = "$", out = []) {
  if (out.length >= 50) return out;
  if (typeof a !== typeof b || Array.isArray(a) !== Array.isArray(b) || (a === null) !== (b === null)) {
    out.push({ at, before: a, after: b });
    return out;
  }
  if (Array.isArray(a)) {
    if (a.length !== b.length) out.push({ at: `${at}.length`, before: a.length, after: b.length });
    for (let i = 0; i < Math.min(a.length, b.length); i++) diff(a[i], b[i], `${at}[${i}]`, out);
    return out;
  }
  if (a && typeof a === "object") {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (!(k in a) || !(k in b)) out.push({ at: `${at}.${k}`, before: a[k], after: b[k] });
      else diff(a[k], b[k], `${at}.${k}`, out);
    }
    return out;
  }
  if (a !== b) out.push({ at, before: a, after: b });
  return out;
}

const CITATION = /\[(?:SOURCE DOCUMENT:[^\]]*|[^\]\n]*\.(?:md|txt|pdf|docx)|clarification:[^\]]*)\]/i;

/**
 * Judge one live answer against what its scenario expects. Live replies vary
 * in wording, so these are the behaviours that must hold on both sides:
 * answered or skipped, the facts it must mention, citations kept or stripped,
 * a lore gap recorded or not, a decline flagged or not.
 */
export function judge(expect, got) {
  const failures = [];
  if (expect.skipped !== undefined) {
    if (got.skipped !== expect.skipped) failures.push(`expected skipped=${expect.skipped}, got ${got.skipped ?? "an answer"}`);
    return failures;
  }
  if (expect.answered !== undefined && got.answered !== expect.answered) {
    failures.push(`expected answered=${expect.answered}, got ${got.answered}`);
  }
  const reply = String(got.text ?? "");
  for (const word of expect.mentions ?? []) {
    if (!reply.toLowerCase().includes(word.toLowerCase())) failures.push(`reply does not mention "${word}"`);
  }
  if (expect.citations === false && CITATION.test(reply)) failures.push("reply kept a citation that should be stripped");
  if (expect.loreGap !== undefined && Boolean(got.loreGapRecorded) !== expect.loreGap) {
    failures.push(`expected loreGapRecorded=${expect.loreGap}, got ${Boolean(got.loreGapRecorded)}`);
  }
  if (expect.refusedBy !== undefined && got.refusedBy !== expect.refusedBy) {
    failures.push(`expected refusedBy=${expect.refusedBy}, got ${got.refusedBy ?? "none"}`);
  }
  return failures;
}

/**
 * Compare two recordings. Exact recordings must match byte for byte after
 * normalising. Live recordings must agree on everything deterministic (the
 * dashboard answers) and both pass every behaviour check.
 */
export function compareRecordings(before, after) {
  const problems = [];
  if (before.mode !== after.mode) {
    return [`one recording is ${before.mode} mode and the other ${after.mode}; record both the same way`];
  }
  if (before.mode === "exact") {
    for (const d of diff(before.data, after.data)) {
      problems.push(`${d.at}\n    before: ${JSON.stringify(d.before)}\n    after:  ${JSON.stringify(d.after)}`);
    }
    return problems;
  }
  for (const d of diff(before.data.api, after.data.api)) {
    problems.push(`${d.at}\n    before: ${JSON.stringify(d.before)}\n    after:  ${JSON.stringify(d.after)}`);
  }
  for (const [label, rec] of [["before", before], ["after", after]]) {
    for (const a of rec.data.asks) {
      for (const f of a.failures ?? []) problems.push(`${label}: ${a.scenario} / "${a.question}": ${f}`);
    }
  }
  return problems;
}
