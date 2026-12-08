/**
 * Assembles `stage-electron/` — the directory electron-builder packs:
 * the desktop `package.json` shape, the root's production dependencies
 * (plus PGlite for the shell), the built server bundle (`.output/`) and
 * the compiled Electron shell (`dist-electron/`).
 *
 *   node ../desktop/scripts/build.mjs   (server bundle, from repo root)
 *   ... electron:build                   (shell, in desktop/)
 *   node desktop/scripts/stage.mjs
 *   cd desktop && pnpm exec electron-builder --config electron-builder.yml
 *
 * Re-runnable: the stage directory is rebuilt from scratch. Production
 * deps install via pnpm hardlinks from the shared store, so staging is
 * cheap on disk until the builder dereferences them into the installer.
 */
import { spawnSync } from "node:child_process";
import {
	cpSync,
	mkdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const desktopDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const root = resolve(desktopDir, "..");
const stage = resolve(root, "stage-electron");

const rootPkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const desktopPkg = JSON.parse(
	readFileSync(join(desktopDir, "package.json"), "utf8"),
);

rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });

writeFileSync(
	join(stage, "package.json"),
	`${JSON.stringify(
		{
			name: "adeloopcode-desktop",
			version: desktopPkg.version,
			description: desktopPkg.description,
			type: "module",
			main: "dist-electron/main.js",
			dependencies: {
				...rootPkg.dependencies,
				"@electric-sql/pglite": desktopPkg.dependencies["@electric-sql/pglite"],
				"@electric-sql/pglite-socket":
					desktopPkg.dependencies["@electric-sql/pglite-socket"],
			},
		},
		null,
		2,
	)}\n`,
	"utf8",
);
cpSync(join(root, ".output"), join(stage, ".output"), { recursive: true });
// The embedded database applies these at first boot; without them the
// packaged server cannot start (the repo checkout is not shipped).
cpSync(join(root, "supabase", "migrations"), join(stage, "supabase", "migrations"), {
	recursive: true,
});
cpSync(join(desktopDir, "dist-electron"), join(stage, "dist-electron"), {
	recursive: true,
});

// The builder config, adapted to run from inside the stage: no
// directories.app (defaults to here, so its npm layout is detected from
// package-lock.json and collected fast), output back in desktop/release.
// Icon path is relative to this file's new home, so repoint it at the
// desktop build folder.
const builderYml = readFileSync(
	join(desktopDir, "electron-builder.yml"),
	"utf8",
)
	.split(/\r?\n/)
	.filter((line) => !/^\s+app:\s/.test(line))
	.map((line) =>
		line.includes("output: release")
			? line.replace("output: release", "output: ../desktop/release")
			: line.includes("icon: build/icon-256.png")
				? line.replace(
						"build/icon-256.png",
						"../desktop/build/icon-256.png",
					)
				: line,
	)
	.join("\n");
writeFileSync(join(stage, "electron-builder.yml"), builderYml, "utf8");

// Flat npm install (not pnpm): electron-builder's pnpm module collection
// crawls this tree; npm's flat layout is its fast path and dereferences
// cleanly into the packed app.
const install = spawnSync(
	"npm",
	["install", "--omit=dev", "--ignore-scripts", "--legacy-peer-deps"],
	{
		cwd: stage,
		shell: true,
		stdio: "inherit",
	},
);
if (install.error) {
	console.error(`install failed: ${String(install.error)}`);
	process.exit(1);
}
process.exit(install.status ?? 1);
