import { existsSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const BENCHMARK_DIR = path.dirname(fileURLToPath(import.meta.url));
const WORKSPACE_ROOT = path.resolve(BENCHMARK_DIR, "..", "..");
const SRC_ROOT = path.join(WORKSPACE_ROOT, "src");

const FILE_EXTENSIONS = ["", ".ts", ".tsx", ".mts", ".mjs", ".js"];
const INDEX_FILES = ["index.ts", "index.tsx", "index.mts", "index.mjs", "index.js"];

function findExistingFile(basePath) {
  for (const ext of FILE_EXTENSIONS) {
    const candidate = `${basePath}${ext}`;
    if (existsSync(candidate)) {
      try {
        if (statSync(candidate).isFile()) {
          return candidate;
        }
      } catch {
        // Abaikan entri yang tidak dapat diakses
      }
    }
  }

  for (const indexFile of INDEX_FILES) {
    const candidate = path.join(basePath, indexFile);
    if (existsSync(candidate)) {
      try {
        if (statSync(candidate).isFile()) {
          return candidate;
        }
      } catch {
        // Abaikan entri yang tidak dapat diakses
      }
    }
  }

  return null;
}

export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith("@/")) {
    const relPath = specifier.slice(2);
    const resolved = findExistingFile(path.join(SRC_ROOT, relPath));
    if (resolved) {
      return {
        shortCircuit: true,
        url: pathToFileURL(resolved).href,
      };
    }
  }

  if (
    (specifier.startsWith("./") || specifier.startsWith("../")) &&
    context.parentURL &&
    context.parentURL.startsWith("file:") &&
    !context.parentURL.includes("/node_modules/")
  ) {
    const parentDir = path.dirname(fileURLToPath(context.parentURL));
    const resolved = findExistingFile(path.resolve(parentDir, specifier));
    if (resolved) {
      return {
        shortCircuit: true,
        url: pathToFileURL(resolved).href,
      };
    }
  }

  return nextResolve(specifier, context);
}
