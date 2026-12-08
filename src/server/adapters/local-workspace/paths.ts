/**
 * Keeps every file operation inside the workspace the user chose.
 *
 * Paths arrive repository-relative (or `/workspace`-prefixed, the cloud
 * convention). They are canonicalized, checked against reserved Windows
 * names, and verified to stay under the workspace root — including through
 * symlinks and NTFS junctions, which Windows treats as real directories.
 */
import { realpathSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";

const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;

/** A path the harness may use, or a thrown error naming it. */
export function resolveWithin(root: string, requested: string): string {
	const original = requested;
	let text = requested.replace(/\\/g, "/");
	// The cloud convention: /workspace/foo is foo here.
	if (text === "/workspace") text = "";
	else if (text.startsWith("/workspace/"))
		text = text.slice("/workspace/".length);
	else if (text.startsWith("/")) text = text.slice(1);
	if (/^[a-zA-Z]:/.test(text) || text.startsWith("//")) {
		throw new Error(
			`Path ${JSON.stringify(original)} is outside the workspace.`,
		);
	}
	// Windows quietly strips these; refusing beats writing somewhere else.
	for (const segment of text.split("/")) {
		if (segment === "" || segment === ".") continue;
		if (segment !== segment.trim() || segment.endsWith("."))
			throw new Error(
				`Path segment ${JSON.stringify(segment)} is not a valid file name.`,
			);
		if (RESERVED.test(segment))
			throw new Error(
				`Path segment ${JSON.stringify(segment)} is a reserved Windows name.`,
			);
	}
	const candidate = resolve(root, text);
	const rel = relative(root, candidate);
	if (rel === ".." || rel.startsWith(`..\\`) || isAbsolute(rel))
		throw new Error(`Path ${JSON.stringify(original)} escapes the workspace.`);
	// A junction or symlink inside the workspace must not point outside it.
	try {
		const real = realpathSync(candidate);
		const realRel = relative(realpathSync(root), real);
		if (realRel === ".." || realRel.startsWith(`..\\`) || isAbsolute(realRel))
			throw new Error(
				`Path ${JSON.stringify(original)} escapes the workspace.`,
			);
	} catch (error) {
		if (
			error instanceof Error &&
			error.message.includes("escapes the workspace")
		)
			throw error;
		const code = (error as NodeJS.ErrnoException).code;
		if (code !== "ENOENT" && code !== "ENOTDIR") throw error;
		// The leaf does not exist yet (a write): check the nearest real parent.
		try {
			const parent = realpathSync(dirname(candidate));
			const parentRel = relative(realpathSync(root), parent);
			if (
				parentRel === ".." ||
				parentRel.startsWith(`..\\`) ||
				isAbsolute(parentRel)
			)
				throw new Error(
					`Path ${JSON.stringify(original)} escapes the workspace.`,
				);
		} catch (parentError) {
			if (
				parentError instanceof Error &&
				parentError.message.includes("escapes the workspace")
			)
				throw parentError;
			const parentCode = (parentError as NodeJS.ErrnoException).code;
			if (parentCode !== "ENOENT" && parentCode !== "ENOTDIR")
				throw parentError;
		}
	}
	return candidate;
}

/** The workspace root itself, with `/workspace` translated away. */
export function workspaceJoin(root: string, ...parts: string[]): string {
	return join(root, ...parts);
}
