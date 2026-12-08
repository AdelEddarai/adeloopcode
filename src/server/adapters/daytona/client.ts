/**
 * The slice of Daytona's REST API a workspace host needs.
 *
 * Daytona runs a sandbox as a real Linux VM. This client only exists so the
 * project can create that VM, copy the signed workspace host into it, run it,
 * and read its public preview URL; the app itself then talks to the host over
 * the existing signed "workspace host v1" protocol, exactly as it does to an
 * EC2 host. Keeping the calls here (instead of an SDK) means no new dependency,
 * no build step, and a fake `fetch` can test every request.
 *
 * API: https://app.daytona.io/api (Bearer key)
 * Toolbox: https://proxy.app.daytona.io/toolbox/{sandboxId}
 */
const DEFAULT_API_URL = "https://app.daytona.io/api";
const DEFAULT_PROXY_URL = "https://proxy.app.daytona.io/toolbox";

export type DaytonaConfig = {
	readonly apiKey: string;
	readonly apiUrl?: string;
	readonly proxyUrl?: string;
	/** Injected in tests; defaults to the global fetch. */
	readonly fetch?: typeof fetch;
};

/** DAYTONA_API_KEY plus optional overrides; null when no key is configured. */
export function daytonaConfigFromEnv(
	env: Record<string, string | undefined> = process.env,
): DaytonaConfig | null {
	const apiKey = env.DAYTONA_API_KEY?.trim();
	if (!apiKey) return null;
	return {
		apiKey,
		...(env.DAYTONA_API_URL?.trim()
			? { apiUrl: env.DAYTONA_API_URL.trim() }
			: {}),
		...(env.DAYTONA_PROXY_URL?.trim()
			? { proxyUrl: env.DAYTONA_PROXY_URL.trim() }
			: {}),
	};
}

/** A response that was not 2xx, with the status a caller can branch on. */
export class DaytonaApiError extends Error {
	constructor(
		readonly operation: string,
		readonly status: number,
		message: string,
	) {
		super(message);
		this.name = "DaytonaApiError";
	}
}

export type DaytonaSandbox = {
	readonly id: string;
	readonly name?: string;
	readonly state: string;
	readonly snapshot?: string;
	readonly cpu?: number;
	readonly memory?: number;
	readonly disk?: number;
	readonly autoStopInterval?: number;
	readonly autoDeleteInterval?: number;
	readonly autoArchiveInterval?: number;
	/** Set when the platform enforces a maximum lifespan; the sandbox dies then. */
	readonly autoDestroyAt?: string;
	/** Whether the HTTP preview port needs no Daytona preview token. */
	readonly public?: boolean;
	readonly errorReason?: string;
};

/** The fields the provisioner sets; everything else keeps Daytona's default. */
export type DaytonaCreateSandbox = {
	readonly name?: string;
	readonly snapshot?: string;
	readonly public?: boolean;
	/** Minutes; 0 disables auto-stop. */
	readonly autoStopInterval?: number;
	/** Minutes; negative disables auto-delete. 0 deletes the sandbox when it stops. */
	readonly autoDeleteInterval?: number;
	/** Minutes; 0 uses the maximum interval. */
	readonly autoArchiveInterval?: number;
	/** Wall-clock lifespan in minutes, even while stopped; 0 disables it. */
	readonly ttlMinutes?: number;
	readonly cpu?: number;
	readonly memory?: number;
	readonly disk?: number;
	readonly env?: Record<string, string>;
	readonly labels?: Record<string, string>;
	readonly target?: string;
};

/** What a shell command in the sandbox answered (the toolbox's shape). */
export type DaytonaExecResult = {
	readonly exitCode: number;
	readonly result: string;
};

export type DaytonaPreview = {
	readonly sandboxId: string;
	readonly url: string;
	readonly token?: string;
};

export function createDaytonaClient(config: DaytonaConfig) {
	const fetcher = config.fetch ?? fetch;
	const apiUrl = (config.apiUrl ?? DEFAULT_API_URL).replace(/\/+$/, "");
	const proxyUrl = (config.proxyUrl ?? DEFAULT_PROXY_URL).replace(/\/+$/, "");

	async function call<T>(
		operation: string,
		url: string,
		init: RequestInit,
	): Promise<T> {
		const response = await fetcher(url, {
			...init,
			headers: {
				authorization: `Bearer ${config.apiKey}`,
				...(init.headers ?? {}),
			},
		});
		const text = await response.text();
		if (!response.ok)
			throw new DaytonaApiError(
				operation,
				response.status,
				`${operation} failed with ${response.status}: ${text.slice(0, 500)}`,
			);
		return (text ? JSON.parse(text) : {}) as T;
	}

	const api = <T>(operation: string, path: string, init: RequestInit = {}) =>
		call<T>(operation, `${apiUrl}${path}`, init);

	const sandboxPath = (idOrName: string) =>
		`/sandbox/${encodeURIComponent(idOrName)}`;

	// The toolbox base is stable for a sandbox's life; one API read per id.
	const toolboxBases = new Map<string, Promise<string>>();

	const client = {
		/** Every sandbox in the organisation, newest first as Daytona returns it. */
		async list(): Promise<readonly DaytonaSandbox[]> {
			const page = await api<unknown>("list sandboxes", "/sandbox?limit=100");
			if (Array.isArray(page)) return page as readonly DaytonaSandbox[];
			const items = (page as { items?: readonly DaytonaSandbox[] }).items;
			return items ?? [];
		},

		async find(name: string): Promise<DaytonaSandbox | undefined> {
			return (await client.list()).find((sandbox) => sandbox.name === name);
		},

		get(idOrName: string): Promise<DaytonaSandbox> {
			return api("get sandbox", sandboxPath(idOrName));
		},

		create(input: DaytonaCreateSandbox): Promise<DaytonaSandbox> {
			return api("create sandbox", "/sandbox", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify(input),
			});
		},

		/** Deleting a sandbox that is already gone is not an error. */
		async destroy(idOrName: string): Promise<void> {
			try {
				await api("delete sandbox", sandboxPath(idOrName), {
					method: "DELETE",
				});
			} catch (error) {
				if (error instanceof DaytonaApiError && error.status === 404) return;
				throw error;
			}
		},

		start(idOrName: string): Promise<DaytonaSandbox> {
			return api("start sandbox", `${sandboxPath(idOrName)}/start`, {
				method: "POST",
			});
		},

		stop(idOrName: string): Promise<DaytonaSandbox> {
			return api("stop sandbox", `${sandboxPath(idOrName)}/stop`, {
				method: "POST",
			});
		},

		pause(idOrName: string): Promise<DaytonaSandbox> {
			return api("pause sandbox", `${sandboxPath(idOrName)}/pause`, {
				method: "POST",
			});
		},

		/** A template image of the sandbox; VM sandboxes must be stopped first. */
		snapshot(idOrName: string, name: string): Promise<DaytonaSandbox> {
			return api("snapshot sandbox", `${sandboxPath(idOrName)}/snapshot`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ name }),
			});
		},

		/** Makes the HTTP preview port reachable without a Daytona token. */
		setPublic(idOrName: string, value: boolean): Promise<DaytonaSandbox> {
			return api("set public", `${sandboxPath(idOrName)}/public/${value}`, {
				method: "POST",
			});
		},

		previewUrl(idOrName: string, port: number): Promise<DaytonaPreview> {
			return api(
				"preview url",
				`${sandboxPath(idOrName)}/ports/${port}/preview-url`,
			);
		},

		/** The base URL the SDK's toolbox calls use for this sandbox. */
		toolboxUrl(idOrName: string): Promise<string> {
			const cached = toolboxBases.get(idOrName);
			if (cached) return cached;
			const fallback = `${proxyUrl}/${encodeURIComponent(idOrName)}`;
			const base = api<{ url?: string }>(
				"toolbox url",
				`${sandboxPath(idOrName)}/toolbox-proxy-url`,
			)
				.then((answer) => {
					const base = (answer.url ?? fallback).replace(/\/+$/, "");
					// The live endpoint answers a bare proxy base (…/toolbox) with no
					// sandbox segment; posting to …/toolbox/process/execute is a 401.
					// Append the id unless the answer already ends with it.
					const segment = encodeURIComponent(idOrName);
					return base.endsWith(`/${segment}`) || base.endsWith(`/${idOrName}`)
						? base
						: `${base}/${segment}`;
				})
				// An older API without the endpoint still has the proxy path.
				.catch((error) => {
					if (
						error instanceof DaytonaApiError &&
						(error.status === 404 || error.status === 400)
					)
						return fallback;
					throw error;
				});
			toolboxBases.set(idOrName, base);
			// A failed read is retried by the next call.
			base.catch(() => toolboxBases.delete(idOrName));
			return base;
		},

		/** Runs one shell command; `timeoutMs` is converted to whole seconds. */
		async exec(
			idOrName: string,
			command: string,
			timeoutMs = 30_000,
		): Promise<DaytonaExecResult> {
			const base = await client.toolboxUrl(idOrName);
			return call<DaytonaExecResult>(
				"execute command",
				`${base}/process/execute`,
				{
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({
						command,
						timeout: Math.max(1, Math.ceil(timeoutMs / 1000)),
					}),
				},
			);
		},

		/** Writes bytes to `path` in the sandbox (the destination directory must exist). */
		async upload(
			idOrName: string,
			path: string,
			bytes: Uint8Array,
		): Promise<void> {
			const base = await client.toolboxUrl(idOrName);
			const form = new FormData();
			form.append(
				"file",
				new Blob([bytes as unknown as BlobPart]),
				path.split("/").at(-1) || "file",
			);
			await call(
				"upload file",
				`${base}/files/upload-v2?path=${encodeURIComponent(path)}`,
				{ method: "POST", body: form },
			);
		},

		/** Reads bytes from `path`; null when the file does not exist. */
		async download(idOrName: string, path: string): Promise<Uint8Array | null> {
			const base = await client.toolboxUrl(idOrName);
			const response = await fetcher(
				`${base}/files/download?path=${encodeURIComponent(path)}`,
				{ headers: { authorization: `Bearer ${config.apiKey}` } },
			);
			if (response.status === 404) return null;
			if (!response.ok)
				throw new DaytonaApiError(
					"download file",
					response.status,
					`download file failed with ${response.status}`,
				);
			return new Uint8Array(await response.arrayBuffer());
		},
	};

	return client;
}

export type DaytonaClient = ReturnType<typeof createDaytonaClient>;
