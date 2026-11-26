import { register } from "node:module";
import process from "node:process";

register("./resolve-hook.mjs", import.meta.url);

// Muat .env.local berbasis root proyek sebelum modul provider & runner diimpor
const { loadBenchmarkEnv } = await import("./env.ts");
const preloadedEnvResult = loadBenchmarkEnv();

const { main } = await import("./run.ts");
const exitCode = await main(process.argv.slice(2), { preloadedEnvResult });
process.exitCode = exitCode;

