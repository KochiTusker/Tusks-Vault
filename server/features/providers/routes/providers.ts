import { Router } from "express";
import { getSettings } from "../../settings/index";
import { listProviderStatuses } from "../services/registry";
import { listKeys } from "../services/keys/store";

export const providersRouter = Router();

providersRouter.get("/api/providers", (_req, res) => {
  const keys = listKeys();
  const statuses = listProviderStatuses(getSettings()).map(s => ({
    ...s,
    storedKeyCount: keys.filter(k => k.provider === s.id).length,
  }));
  res.json(statuses);
});
