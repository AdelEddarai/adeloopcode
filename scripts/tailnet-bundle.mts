/**
 * Friday's own Tailscale (tailnet/main.go; spec 21), built for the app being packaged into build/tailnet/<os>-<arch>, which
 * electron-builder puts in the app as Resources/tailnet (extraResources in scripts/oss-export.mts). With Tailscale's licence beside it
 * (BSD-3-Clause; Friday stays MIT).
 *
 *   npx tsx scripts/tailnet-bundle.mts                 this computer's system and chip
 *   FRIDAY_TAILNET_TARGETS=mac-arm64,mac-x64,win-x64,linux-x64 npx tsx scripts/tailnet-bundle.mts
 *
 * Without Go it skips, saying so: that app then uses an installed Tailscale only (local/tailnet-builtin.ts builtinBin finds none).
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = path.join(root, "tailnet");
const goos: Record<string, string> = { mac: "darwin", win: "windows", linux: "linux" };
const goarch: Record<string, string> = { x64: "amd64", arm64: "arm64" };
const here = `${process.platform === "darwin" ? "mac" : process.platform === "win32" ? "win" : "linux"}-${os.arch()}`;
const targets = (process.env.FRIDAY_TAILNET_TARGETS || here).split(",").map((t) => t.trim()).filter(Boolean);

let go = "go";
try {
  execFileSync(go, ["version"], { stdio: "ignore" });
} catch {
  go = existsSync("/opt/homebrew/bin/go") ? "/opt/homebrew/bin/go" : "";
}
if (!go || !existsSync(path.join(src, "go.mod"))) {
  console.log("[tailnet] Go isn't installed here, so this build has no Tailscale of its own (an installed Tailscale still works).");
  process.exit(0);
}
const modDir = execFileSync(go, ["list", "-m", "-f", "{{.Dir}}", "tailscale.com"], { cwd: src, encoding: "utf8" }).trim();
for (const t of targets) {
  const [o, a] = t.split("-");
  if (!goos[o!] || !goarch[a!]) throw new Error(`Not a target: ${t}`);
  const out = path.join(root, "build", "tailnet", t);
  mkdirSync(out, { recursive: true });
  const exe = path.join(out, o === "win" ? "friday-tailnet.exe" : "friday-tailnet");
  execFileSync(go, ["build", "-trimpath", "-ldflags", "-s -w", "-o", exe, "."], { cwd: src, stdio: "inherit", env: { ...process.env, CGO_ENABLED: "0", GOOS: goos[o!], GOARCH: goarch[a!] } });
  // Go's module cache is read-only, and so is a copy of its file: the last build's goes first.
  rmSync(path.join(out, "TAILSCALE-LICENSE.txt"), { force: true });
  if (existsSync(path.join(modDir, "LICENSE"))) copyFileSync(path.join(modDir, "LICENSE"), path.join(out, "TAILSCALE-LICENSE.txt"));
  console.log(`[tailnet] built ${path.relative(root, exe)}`);
}
