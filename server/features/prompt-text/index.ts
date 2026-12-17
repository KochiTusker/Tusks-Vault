// prompt-text: the feature's entry point. Other features and the composition root
// import from here, never from a file inside this folder
// (docs/dev/tests/boundaries.test.ts, decision 0007). It re-exports only
// what they use.

export { pdfAsPromptText, sanitizeUserQuery } from "./services/sanitize";
export {
  CANONICAL_RULES_BLOCK,
  DEFAULT_SYSTEM_INSTRUCTION,
  ENGAGEMENT_CLAUSE,
  LORE_GAP_TRIGGER_FRAGMENT,
  MATERIAL_CONTEXT,
  PERSONA_VOICE_CLOSURE,
  SPECULATIVE_OVERRIDE,
  buildGuardrailsNudge,
  hasCanonicalRules,
} from "./services/system";
