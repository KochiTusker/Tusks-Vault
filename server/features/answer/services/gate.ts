// Gate stage: may this question be answered at all, right now? The pause
// switch, the surface switch and the asker's cooldown, checked before any
// work so a silent bot costs nothing.

import { getSettings } from "../../settings/index";
import { isSurfaceEnabled } from "./surfaces";
import { checkCooldown } from "./queue";
import type { AskResult, Question, SurfaceId } from "./types";

/** Flat, not a union — `strictNullChecks` is off in this repo. */
export interface AnswerGate {
  allowed: boolean;
  reason?: "paused" | "disabled";
}

/**
 * May this surface answer at all, right now?
 *
 * Separate from ask() and exported deliberately. A surface has side effects it
 * must not perform when the bot is silent — Discord's typing indicator is the
 * clearest: the original handler checked pause *before* sendTyping precisely
 * so a paused bot produces no "Tusk is typing…" flicker, and no reply to a
 * bare mention either. A gate that can only be consulted by calling ask() is a
 * gate that arrives too late to honour that.
 *
 * ask() re-checks this itself, so a surface that forgets is still safe; this
 * is about being silent *earlier*, not about being safe.
 */
export function answerGate(surface: SurfaceId): AnswerGate {
  const settings = getSettings();
  if (settings.botPaused) return { allowed: false, reason: "paused" };
  if (!isSurfaceEnabled(settings, surface)) return { allowed: false, reason: "disabled" };
  return { allowed: true };
}

/** The gate as ask() runs it: null when the question may go on, otherwise the
 *  skipped result to return. */
export function admitQuestion(question: Question): AskResult | null {
  // Same gate the surface should already have consulted. Re-checked here so a
  // surface that forgets still cannot make the bot speak while it is off —
  // and logged either way, because "the bot ignored me" is the most common
  // support question and the log should already answer it.
  const gate = answerGate(question.surface);
  if (!gate.allowed) {
    console.log(
      `[ask] ${gate.reason} — ignoring ${question.surface} question from ${question.asker.displayName}`
    );
    return { answered: false, skipped: gate.reason };
  }

  // One person may not occupy the queue on their own. Checked before any work
  // so a held-down Enter key costs nothing — not a prompt assembly, not an
  // embedding, and certainly not a queue slot.
  const cooldown = checkCooldown(question.surface, question.asker.id);
  if (!cooldown.allowed) {
    console.log(
      `[ask] cooldown — ignoring ${question.surface} question from ${question.asker.displayName}`
    );
    return { answered: false, skipped: "cooldown", retryInMs: cooldown.retryInMs };
  }
  return null;
}
