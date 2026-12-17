import fs from "fs";
import path from "path";
import { Router } from "express";
import express from "express";
import { getSettings } from "../../settings/index";
import {
  probeTomes,
  scanChronicles,
  importChronicles,
} from "../services/tomes";
import {
  KNOWLEDGE_DIR,
  KNOWLEDGE_DIR_IS_EXTERNAL,
  KNOWLEDGE_DIR_REASON,
  LORE_ROOT_DIR,
  SESSIONS_SUBDIR,
} from "../../../platform/paths";
import { loopbackOnly } from "../../../platform/loopback-only";

export const integrationsRouter = Router();

// Every route here acts on the HOST filesystem: it enumerates a directory the
// user named, or copies files out of it into the knowledge corpus. Under HOST=0.0.0.0 a LAN visitor reaches this router by
// design, so it carries the same prefix-level gate as /api/obsidian/*.
//
// Gating at the PREFIX rather than per route is the point: the Obsidian side
// got every one of its routes covered for free precisely because the gate sits on
// the mount, and a new route here should be protected the day it is added
// rather than the day someone remembers.
integrationsRouter.use("/api/integrations", loopbackOnly());

// GET /api/integrations/tomes — probe + chronicle list in one call so the
// UI only needs to round-trip once to render the section.
integrationsRouter.get("/api/integrations/tomes", (_req, res) => {
  const settings = getSettings();
  const probe = probeTomes(settings.tomesSessionsPath ?? null);
  const chronicles = probe.sessionsPath ? scanChronicles(probe.sessionsPath) : [];
  res.json({ probe, chronicles });
});

// POST /api/integrations/tomes/sync — copy every non-yet-imported chronicle
// from the resolved Tomes Sessions folder into Vault's Lore/.
integrationsRouter.post("/api/integrations/tomes/sync", express.json({ limit: "10kb" }), (_req, res) => {
  const settings = getSettings();
  const probe = probeTomes(settings.tomesSessionsPath ?? null);
  if (!probe.found || !probe.sessionsPath) {
    res.status(404).json({
      error: "Tusk's Tomes Sessions folder not found.",
      candidatesChecked: probe.candidatesChecked,
    });
    return;
  }
  const chronicles = scanChronicles(probe.sessionsPath);
  const result = importChronicles(chronicles);
  res.json({ ok: true, sessionsPath: probe.sessionsPath, ...result });
});

// ─── The lore folder (shared between Vault + Tomes) ──────────────────────

/** GET /api/integrations/tusks-lore
 *  Detection-only endpoint for the dashboard's lore folder card: the
 *  boot-time resolution decision. The folder itself is chosen with the
 *  folder window (POST /api/obsidian/pick-folder) and saved as
 *  settings.loreFolderPath, or followed from Tusk's Tomes. */
integrationsRouter.get("/api/integrations/tusks-lore", (_req, res) => {
  res.json({
    resolution: KNOWLEDGE_DIR_REASON,
    isExternal: KNOWLEDGE_DIR_IS_EXTERNAL,
    loreRoot: LORE_ROOT_DIR,
    loreRootExists: fs.existsSync(LORE_ROOT_DIR),
    knowledgeDir: KNOWLEDGE_DIR,
  });
});
