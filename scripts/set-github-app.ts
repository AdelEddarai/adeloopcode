/**
 * Writes the GitHub App credentials into `.env.cloudflare`.
 *
 *   node --import tsx scripts/set-github-app.ts
 *
 * Those values make "Connect GitHub" work (repository access, clone/push,
 * pull requests). They are different from the GitHub **OAuth App** used to
 * sign in (`GITHUB_OAUTH_*`). Get them from https://github.com/settings/apps
 * → your app: App ID, Client ID, a client secret, the private key (.pem) and
 * the slug in the page URL.
 *
 * The private key is stored as one line with `\n` escapes, the form
 * scripts/deploy-adeloopcode.ts turns back into a real PEM.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline/promises";

const file = resolve(".env.cloudflare");
if (!existsSync(file))
	throw new Error("Create .env.cloudflare first (copy .env.cloudflare.example).");

const lines = readFileSync(file, "utf8").split(/\r?\n/);

/** Current value of a key, so a re-run can keep what is already there. */
function current(key: string) {
	for (const line of lines) {
		const at = line.indexOf("=");
		if (at > 0 && line.slice(0, at).trim() === key)
			return line.slice(at + 1).trim().replace(/^['"]|['"]$/g, "");
	}
	return "";
}

function setValue(key: string, value: string) {
	const index = lines.findIndex((line) => {
		const at = line.indexOf("=");
		return at > 0 && line.slice(0, at).trim() === key;
	});
	const entry = `${key}=${value}`;
	if (index >= 0) lines[index] = entry;
	else lines.push(entry);
}

const ask = createInterface({ input: process.stdin, output: process.stdout });
const question = async (label: string, fallback = "") => {
	const answer = (await ask.question(`${label}${fallback ? ` [${fallback}]` : ""}: `)).trim();
	return answer || fallback;
};

try {
	console.log(
		"Paste the values from https://github.com/settings/apps → your app.\n" +
			"Enter keeps the current value. Secrets are typed, not echoed to any log.\n",
	);

	const appId = await question("App ID (number)", current("GITHUB_APP_ID"));
	if (!/^\d+$/.test(appId))
		throw new Error("App ID is the number near the top of the app page.");

	const clientId = await question("Client ID", current("GITHUB_APP_CLIENT_ID"));
	if (!clientId || clientId.startsWith("placeholder"))
		throw new Error("Client ID is required (looks like Iv23li…).");

	const clientSecret = await question(
		"Client secret (Generate a new client secret)",
		current("GITHUB_APP_CLIENT_SECRET").startsWith("placeholder")
			? ""
			: current("GITHUB_APP_CLIENT_SECRET"),
	);
	if (!clientSecret) throw new Error("Client secret is required.");

	const slug = await question("App slug (from the page URL)", current("GITHUB_APP_SLUG") || "adeloopcode");
	if (!/^[a-z0-9-]+$/.test(slug))
		throw new Error("The slug is lowercase letters, digits and hyphens only.");

	const existingKey = current("GITHUB_PRIVATE_KEY");
	const keyPath = await question(
		"Path to the downloaded .pem private key (blank = keep current)",
		"",
	);
	let privateKey = existingKey;
	if (keyPath) {
		const pem = readFileSync(resolve(keyPath), "utf8").trim();
		if (!pem.includes("BEGIN") || !pem.includes("END"))
			throw new Error(`${keyPath} is not a PEM private key.`);
		privateKey = pem.replace(/\r?\n/g, "\\n");
	}
	if (!privateKey.includes("BEGIN"))
		console.warn(
			"\nWARNING: no private key yet. Connecting and choosing repos works,\n" +
				"but cloning/pushing needs GITHUB_PRIVATE_KEY (re-run later).\n",
		);

	setValue("GITHUB_APP_ID", appId);
	setValue("GITHUB_APP_CLIENT_ID", clientId);
	setValue("GITHUB_APP_CLIENT_SECRET", clientSecret);
	setValue("GITHUB_APP_SLUG", slug);
	setValue("GITHUB_PRIVATE_KEY", privateKey);
	writeFileSync(file, `${lines.join("\n").replace(/\n+$/, "")}\n`);

	console.log(
		"\nWrote the GitHub App values into .env.cloudflare.\nNext:\n" +
			"  node --env-file=.env.cloudflare --import tsx scripts/deploy-adeloopcode.ts\n" +
			"  node --env-file=.env.cloudflare --import tsx scripts/infra.ts deploy cloudflare --stage development --prebuilt --secrets-file .secrets/adeloopcode-secrets.json\n",
	);
} finally {
	ask.close();
}
