// The grade scale, shared by the server (which grades models) and the
// dashboard (which ranks them for the person choosing). Pure: no I/O, no
// imports, so both sides can load it.
//
// One grade per model, averaged from cost, accuracy and maturity; the server's
// model-catalogue feature computes each axis
// (server/features/model-catalogue/services/model-grades.ts).

export type Grade = "A+" | "A" | "B" | "C" | "C-" | "D" | "D-" | "F";

/** Ordered best to worst. The single place that ordering is defined, so
 *  averaging and sorting cannot disagree about which way is up. */
export const GRADE_ORDER: Grade[] = ["A+", "A", "B", "C", "C-", "D", "D-", "F"];

/** Points per grade, evenly spaced so an average of two adjacent grades lands
 *  between them rather than being dragged by an arbitrary curve. */
const GRADE_POINTS: Record<Grade, number> = {
  "A+": 7,
  A: 6,
  B: 5,
  C: 4,
  "C-": 3,
  D: 2,
  "D-": 1,
  F: 0,
};

export function gradeFromPoints(points: number): Grade {
  const rounded = Math.round(points);
  const hit = GRADE_ORDER.find(g => GRADE_POINTS[g] === Math.max(0, Math.min(7, rounded)));
  return hit ?? "F";
}

/**
 * Fallback minimum, used only when the install has not been measured.
 *
 * A constant is the wrong shape for this and is kept only as a floor: what a
 * model actually needs depends on how the lore reaches the prompt, which
 * varies by an order of magnitude between a whole-corpus concatenation and a
 * mapped vault. `measureContextRequirement()` in the knowledge layer computes
 * the real figure; callers that have it should pass it, and a caller that has
 * not measured gets a number that is at least not optimistic.
 */
export const MIN_USABLE_CONTEXT = 32_000;

export interface ModelGrades {
  cost: Grade;
  accuracy: Grade | null;
  maturity: Grade | null;
  /** Average of whichever grades exist. Null when nothing but cost is known —
   *  a single-axis "overall" would read as a verdict on all three. */
  overall: Grade | null;
  /** Which axes were actually measured, so the UI can say what it is missing
   *  rather than presenting a partial average as complete. */
  measured: Array<"cost" | "accuracy" | "maturity">;
  /**
   * Set when the model cannot hold a lore prompt regardless of how it scored.
   *
   * None of the three graded axes notice this, and the gap is not academic:
   * the best-scoring model in the first two sweeps was an 8k-context one that
   * aced every suite and could not fit a single retrieved question. A table
   * that ranks it first without saying so is lying by omission.
   */
  contextTooSmall?: boolean;
}

export function combineGrades(
  cost: Grade,
  accuracy: Grade | null,
  maturity: Grade | null,
  contextLength?: number,
  /** Tokens this install's prompts actually need. Defaults to the floor. */
  requiredContext: number = MIN_USABLE_CONTEXT
): ModelGrades {
  const measured: Array<"cost" | "accuracy" | "maturity"> = ["cost"];
  const points = [GRADE_POINTS[cost]];
  if (accuracy) {
    measured.push("accuracy");
    points.push(GRADE_POINTS[accuracy]);
  }
  if (maturity) {
    measured.push("maturity");
    points.push(GRADE_POINTS[maturity]);
  }
  const overall =
    points.length > 1 ? gradeFromPoints(points.reduce((a, b) => a + b, 0) / points.length) : null;
  return {
    cost,
    accuracy,
    maturity,
    overall,
    measured,
    ...(contextLength !== undefined && contextLength > 0 && contextLength < requiredContext
      ? { contextTooSmall: true }
      : {}),
  };
}
