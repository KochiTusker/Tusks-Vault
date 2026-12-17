// Characterisation of Vault's externally observable surface.
//
// Pins, in one committed snapshot (surface.snapshot.json beside this file):
//   routes      every Express route and the middleware in front of it, in
//               mount order, exactly as registerRoutes() builds the table
//   settings    the field names and value types of settings.json as
//               getSettings() returns them for a fresh install (never values)
//   mcpTools    the MCP tool listing a client sees: names, descriptions and
//               input schemas
//   envVars     every environment variable the server code references
//   npmScripts  package.json scripts
//
// It asserts nothing about what the surface SHOULD be. A refactor that moves
// code but keeps behaviour leaves the snapshot alone; one that changes the
// surface fails here with a per-section diff naming what moved.
//
//   Regenerate (only for an intended change, reviewed line by line):
//   UPDATE_SURFACE=1 npx vitest run server/__golden__/surface.test.ts

import { describe, expect, it, vi } from "vitest";

// Middleware factories return anonymous arrows. Give the gate a stable name so
// the route listing can say which routes sit behind it — losing it from a
// route is exactly the regression this snapshot exists to catch.
vi.mock("../platform/loopback-only", async orig => {
  const m = await orig<typeof import("../platform/loopback-only")>();
  return {
    ...m,
    loopbackOnly: () => {
      const fn = m.loopbackOnly();
      Object.defineProperty(fn, "name", { value: "loopbackOnly" });
      return fn;
    },
  };
});

import fs from "node:fs";
import path from "node:path";
import express, { type Express } from "express";
import { registerRoutes } from "../platform/routes";
import { getSettings } from "../features/settings/services/settings";
import { toolListing } from "../features/mcp-bridge/services/tools";
import { REPO_ROOT, flatten, listRoutes, scanEnvVars, shapeOf } from "./surface-scan";
import { scriptsCallingStrippedPaths } from "../../scripts/lib/public-exclude.mjs";

const SNAPSHOT = path.join(REPO_ROOT, "server", "__golden__", "surface.snapshot.json");

function currentSurface(): Record<string, unknown> {
  const app: Express = express();
  registerRoutes(app);
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8"));
  return {
    routes: listRoutes(app),
    settings: shapeOf(getSettings()),
    mcpTools: toolListing(),
    envVars: scanEnvVars(path.join(REPO_ROOT, "server")),
    npmScripts: pkg.scripts,
  };
}

describe("externally observable surface", () => {
  const surface = currentSurface();

  if (process.env.UPDATE_SURFACE === "1") {
    fs.writeFileSync(SNAPSHOT, `${JSON.stringify(surface, null, 2)}\n`, "utf8");
  }
  const pinned = JSON.parse(fs.readFileSync(SNAPSHOT, "utf8")) as Record<string, unknown>;

  // The release tree has no dev-only scripts (scripts/site/ and the like are
  // stripped, and the release drops the npm scripts that call them), so the
  // pin is read without the scripts that call a path this tree no longer has.
  // The dev tree is told apart by holding the exclusion list (a release strips
  // it); there the pin is read whole.
  const expectedSection = (section: string): unknown => {
    if (section !== "npmScripts" || fs.existsSync(path.join(REPO_ROOT, ".public-exclude"))) return pinned[section];
    const scripts = pinned.npmScripts as Record<string, string>;
    const named = new Set(Object.values(scripts).flatMap((cmd) => String(cmd).match(/scripts\/[\w./-]+/g) ?? []));
    const gone = [...named].filter((p) => !fs.existsSync(path.join(REPO_ROOT, p)));
    const dropped = new Set(scriptsCallingStrippedPaths(scripts, gone));
    return Object.fromEntries(Object.entries(scripts).filter(([name]) => !dropped.has(name)));
  };

  it("covers the same sections as the snapshot", () => {
    expect(Object.keys(surface).sort()).toEqual(Object.keys(pinned).sort());
  });

  for (const section of Object.keys(pinned)) {
    it(`${section} is unchanged`, () => {
      // Line lists rather than objects, so a failure prints the lines that
      // moved instead of two whole trees.
      expect(flatten(surface[section])).toEqual(flatten(expectedSection(section)));
    });
  }
});
