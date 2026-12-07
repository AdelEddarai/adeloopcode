/**
 * Prints the two halves of the workspace-host signing key, in the exact shapes
 * the edge and a hand-started host use:
 *
 *   YTIMESY_WORKSPACE_HOST_SIGNING_KEY  base64 PKCS#8 Ed25519 private key (the edge)
 *   WORKSPACE_HOST_PUBLIC_KEY           base64 SPKI Ed25519 public key (the host)
 *
 * The edge derives the private key from BETTER_AUTH_SECRET when the explicit
 * variable is unset (src/domain/workspace-host-key.ts). Pinning it here keeps
 * the pair stable across secret rotation, and lets a host started by hand know
 * the public half without AWS enrollment.
 *
 *   node --env-file=.env.cloudflare --import tsx scripts/workspace-host-keys.ts
 *
 * Nothing is written: paste the private line into .env.cloudflare, and the
 * public line into the host's agent.env (setup-local.sh reads it from there).
 */
import { createPrivateKey, createPublicKey, hkdfSync } from "node:crypto";

/** The same label as derivedWorkspaceHostSigningKey. */
const LABEL = "workspace-host-v1";
/** PKCS#8 DER of an Ed25519 private key, before its 32-byte seed. */
const PKCS8_ED25519_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");
const SIGNING_KEY = /^[A-Za-z0-9+/]{64}$/;
const MIN_ROOT_LENGTH = 32;

function derivedSigningKey(root: string) {
	const seed = Buffer.from(hkdfSync("sha256", root, "", LABEL, 32));
	return Buffer.concat([PKCS8_ED25519_PREFIX, seed]).toString("base64");
}

function publicKeyOf(signingKey: string) {
	const privateKey = createPrivateKey({
		key: Buffer.from(signingKey, "base64"),
		format: "der",
		type: "pkcs8",
	});
	return createPublicKey(privateKey)
		.export({ format: "der", type: "spki" })
		.toString("base64");
}

const explicit = (process.env.YTIMESY_WORKSPACE_HOST_SIGNING_KEY ?? "").trim();
const root = process.env.BETTER_AUTH_SECRET ?? "";
const signingKey = SIGNING_KEY.test(explicit)
	? explicit
	: root.length >= MIN_ROOT_LENGTH
		? derivedSigningKey(root)
		: null;

if (!signingKey) {
	console.error(
		"Set BETTER_AUTH_SECRET (at least 32 characters) in .env.cloudflare, or set YTIMESY_WORKSPACE_HOST_SIGNING_KEY to a 64-character base64 PKCS#8 Ed25519 key.",
	);
	process.exit(1);
}

console.log("# Edge: add this line to .env.cloudflare (then repack secrets and redeploy).");
console.log(`YTIMESY_WORKSPACE_HOST_SIGNING_KEY=${signingKey}`);
console.log("");
console.log("# Host: setup-local.sh reads this; pasting it is enough.");
console.log(`WORKSPACE_HOST_PUBLIC_KEY=${publicKeyOf(signingKey)}`);
