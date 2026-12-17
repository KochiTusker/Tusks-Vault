// Helpers for the characterisation suites in this folder: list an Express
// route table, describe a document's shape, find referenced env vars.
// Test-only; nothing in the app imports this file.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Express } from "express";

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

// ---------------------------------------------------------------- routes --

type Layer = {
  name?: string;
  regexp?: RegExp & { fast_slash?: boolean };
  keys?: { name: string | number }[];
  route?: {
    path: unknown;
    methods: Record<string, boolean>;
    stack: { name?: string }[];
  };
  handle?: { stack?: Layer[] };
};

/** Reconstruct the mount prefix an Express 4 layer was registered under. */
function layerPrefix(layer: Layer): string {
  const re = layer.regexp;
  if (!re || re.fast_slash) return "";
  let src = re.source.replace(/^\^/, "").replace(/\\\/\?\(\?=\\\/\|\$\)$/, "");
  let i = 0;
  src = src.replace(/\(\?:\(\[\^\\\/\]\+\?\)\)/g, () => `:${String(layer.keys?.[i++]?.name ?? "?")}`);
  return src.replace(/\\\//g, "/");
}

function joinPath(prefix: string, p: string): string {
  const joined = `${prefix}${p === "/" ? "" : p}`;
  return joined === "" ? "/" : joined;
}

function walk(stack: Layer[], prefix: string, out: string[]): void {
  for (const layer of stack) {
    if (layer.route) {
      const methods = Object.keys(layer.route.methods)
        .filter(m => layer.route!.methods[m])
        .map(m => m.toUpperCase())
        .sort()
        .join(",");
      const rp = Array.isArray(layer.route.path)
        ? layer.route.path.map(String).join("|")
        : String(layer.route.path);
      const names = layer.route.stack.map(l => l.name || "anonymous");
      // The last layer is the handler; what stands in front of it is the part
      // a refactor must not lose.
      const chain = names.slice(0, -1);
      out.push(`${methods} ${joinPath(prefix, rp)}${chain.length ? ` | ${chain.join(", ")}` : ""}`);
    } else if (layer.name === "router" && layer.handle?.stack) {
      walk(layer.handle.stack, prefix + layerPrefix(layer), out);
    } else {
      out.push(`USE ${joinPath(prefix + layerPrefix(layer), "/")} | ${layer.name || "anonymous"}`);
    }
  }
}

/** Every route and mounted middleware, in the order Express will try them. */
export function listRoutes(app: Express): string[] {
  const out: string[] = [];
  const router = (app as unknown as { _router: { stack: Layer[] } })._router;
  walk(router.stack, "", out);
  // express() installs `query` and `expressInit` on every app; they say
  // nothing about Vault.
  return out.filter(l => l !== "USE / | query" && l !== "USE / | expressInit");
}

// ------------------------------------------------------------- documents --

export type Shape = string | { [k: string]: Shape } | { $array: Shape };

function mergeShapes(a: Shape, b: Shape): Shape {
  if (typeof a === "string" && typeof b === "string") {
    return a === b ? a : [...new Set([...a.split("|"), ...b.split("|")])].sort().join("|");
  }
  if (typeof a === "object" && typeof b === "object" && !("$array" in a) && !("$array" in b)) {
    const out: { [k: string]: Shape } = {};
    for (const k of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
      out[k] = k in a && k in b ? mergeShapes(a[k] as Shape, b[k] as Shape) : ((a[k] ?? b[k]) as Shape);
    }
    return out;
  }
  if (typeof a === "object" && typeof b === "object" && "$array" in a && "$array" in b) {
    return { $array: mergeShapes(a.$array as Shape, b.$array as Shape) };
  }
  return "mixed";
}

/** Field names and value types of a document, never its values. */
export function shapeOf(v: unknown): Shape {
  if (v === null) return "null";
  if (Array.isArray(v)) {
    if (v.length === 0) return { $array: "empty" };
    return { $array: v.map(shapeOf).reduce(mergeShapes) };
  }
  if (typeof v === "object") {
    const out: { [k: string]: Shape } = {};
    for (const k of Object.keys(v as object).sort()) out[k] = shapeOf((v as Record<string, unknown>)[k]);
    return out;
  }
  return typeof v;
}

// -------------------------------------------------------------- env vars --

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "__golden__") sourceFiles(abs, out);
    } else if (/\.ts$/.test(entry.name) && !/\.test\.ts$/.test(entry.name)) {
      out.push(abs);
    }
  }
  return out;
}

/** Every `process.env.NAME` / `process.env["NAME"]` in non-test server code. */
export function scanEnvVars(dir: string): string[] {
  const found = new Set<string>();
  for (const file of sourceFiles(dir)) {
    const src = fs.readFileSync(file, "utf8");
    for (const m of src.matchAll(/process\.env\.([A-Z][A-Z0-9_]*)/g)) found.add(m[1]);
    for (const m of src.matchAll(/process\.env\[\s*["']([A-Z][A-Z0-9_]*)["']\s*\]/g)) found.add(m[1]);
  }
  return [...found].sort();
}

// -------------------------------------------------------------- diffing ---

/** Flatten any value to `path = value` lines so a failing diff names what moved. */
export function flatten(v: unknown, prefix = ""): string[] {
  if (Array.isArray(v)) {
    return v.flatMap((item, i) =>
      typeof item === "object" && item !== null ? flatten(item, `${prefix}[${i}]`) : [`${prefix}[${i}] = ${JSON.stringify(item)}`]
    );
  }
  if (typeof v === "object" && v !== null) {
    return Object.keys(v).flatMap(k => flatten((v as Record<string, unknown>)[k], prefix ? `${prefix}.${k}` : k));
  }
  return [`${prefix} = ${JSON.stringify(v)}`];
}
