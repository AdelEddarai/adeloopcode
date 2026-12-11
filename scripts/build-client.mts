/**
 * Prebuilds the web client into a folder for CLIENT_DIR (Docker/cloud hosts).
 * The brain otherwise bundles the whole client with esbuild at every startup
 * (src/app.ts buildClient), which is far too slow/memory-hungry on small
 * free containers and gets them killed mid-boot. Built once at image build
 * time instead; the runtime just reads the files (loadPrebuilt).
 *
 *   ./node_modules/.bin/tsx scripts/build-client.mts [outDir]
 */
import { build } from "esbuild";
import path from "node:path";
import { clientBuildOptions } from "../src/client-build.js";

const out = process.argv[2] ?? path.join(process.cwd(), "prebuilt-client");
await build(clientBuildOptions(out, true));
console.log(`[build-client] prebuilt -> ${out}`);
