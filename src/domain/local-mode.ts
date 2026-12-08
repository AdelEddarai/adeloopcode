/**
 * Local mode: the desktop app serves its own loopback origin with no sign-in
 * and an embedded database (`ADELOOPCODE_LOCAL_MODE=1`, set only by the
 * desktop launcher). The cloud deployment never sets it, so every allowance
 * gated on it is inert there.
 *
 * Two allowances hang off it, both loopback-only:
 * - the local QA identity (a signed-in user without a cookie), and
 * - model endpoints on the user's own machine (Ollama, LM Studio, a gateway
 *   on localhost), which the public-HTTPS rule would otherwise refuse.
 */
export function localModeEnabled(
	env: { readonly ADELOOPCODE_LOCAL_MODE?: string } = process.env,
): boolean {
	return env.ADELOOPCODE_LOCAL_MODE === "1";
}

/** `localhost`, loopback IPs, and `*.localhost` (RFC 6761, resolves locally). */
export function isLoopbackHostname(hostname: string): boolean {
	const host = hostname.toLowerCase();
	return (
		host === "localhost" ||
		host === "127.0.0.1" ||
		host === "::1" ||
		host.endsWith(".localhost")
	);
}
