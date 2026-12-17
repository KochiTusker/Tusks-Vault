// lore: the feature's entry point. Other features and the composition root
// import from here, never from a file inside this folder
// (docs/dev/tests/boundaries.test.ts, decision 0007). It re-exports only
// what they use.

export { knowledgeRouter } from "./routes/knowledge";
export { obsidianRouter } from "./routes/obsidian";
export {
  describeRequirement,
  describeSelectivity,
  measureContextRequirement,
} from "./services/context-requirement";
export { splitDocuments } from "./services/corpus-stats";
export { clearBrowserCopies } from "./services/browser-copy";
export { applyDeclarations, parseDeclaredEntities } from "./services/doc-frontmatter";
export { splitFrontmatter } from "./services/frontmatter";
export {
  FORGED_VAULT_MARKER,
  ensureKnowledgeDir,
  getKnowledgeBundle,
  listKnowledgeFiles,
} from "./services/loader";
export type { KnowledgeBundle } from "./services/loader";
export { deleteVaultMap } from "./services/obsidian/map";
export { isIngestible, readDocumentText } from "./services/read-document";
export { isSessionMaterial } from "./services/sessions";
export { activeLoreSource } from "./services/source";
export { walkTree } from "./services/walk-tree";
export { buildSurfaceIndex, scanForms } from "./services/surface-index";
export type { SurfaceIndex } from "./services/surface-index";
export { documentStem, sectionDocument } from "./services/units";
export type { LoreUnit } from "./services/units";
