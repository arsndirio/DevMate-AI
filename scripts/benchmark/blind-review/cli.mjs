import { register } from "node:module";
import process from "node:process";

// Daftarkan loader hook benchmark untuk impor TypeScript & alias @/*
// Catatan: Helper ini sepenuhnya offline dan tidak memuat .env maupun .env.local.
register("../resolve-hook.mjs", import.meta.url);

const { main } = await import("./run.ts");
const exitCode = await main(process.argv.slice(2));
process.exitCode = exitCode;

