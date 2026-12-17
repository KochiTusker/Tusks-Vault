import { Express } from "express";
import { statusRouter } from "./status";
import {
  logsRouter,
  diagnosticsRouter,
  updatesRouter,
  devCredentialRouter,
} from "../../features/maintenance/index";
import { knowledgeRouter, obsidianRouter } from "../../features/lore/index";
import { clarificationsRouter, loreGapsRouter } from "../../features/campaign-memory/index";
import { createSettingsRouter } from "../../features/settings/index";
import {
  providersRouter,
  keysRouter,
  claudeCodeRouter,
  modelProbeRouter,
  resolveProvider,
} from "../../features/providers/index";
import { discordRouter } from "../../features/discord/index";
import { modelsRouter, openrouterRouter } from "../../features/model-catalogue/index";
import { forgeRouter } from "../../features/forge/index";
import { integrationsRouter } from "../../features/tomes-link/index";
import { personasRouter } from "../../features/personas/index";
import { docsRouter } from "../../features/help/index";
import { mcpApiRouter, mcpRouter } from "../../features/mcp-bridge/index";

export function registerRoutes(app: Express): void {
  const settingsRouter = createSettingsRouter(resolveProvider);
  app.use(statusRouter);
  app.use(logsRouter);
  app.use(knowledgeRouter);
  app.use(clarificationsRouter);
  app.use(loreGapsRouter);
  app.use(settingsRouter);
  app.use(providersRouter);
  app.use(keysRouter);
  app.use(discordRouter);
  app.use(modelsRouter);
  app.use(openrouterRouter);
  app.use(claudeCodeRouter);
  app.use(obsidianRouter);
  app.use(modelProbeRouter);
  app.use(forgeRouter);
  app.use(diagnosticsRouter);
  app.use(integrationsRouter);
  app.use(updatesRouter);
  app.use(devCredentialRouter);
  app.use(personasRouter);
  app.use(docsRouter);
  app.use(mcpApiRouter);
  app.use(mcpRouter);
}
