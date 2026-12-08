import { describe, expect, it, vi } from "vitest";
import { createDaytonaClient, daytonaConfigFromEnv } from "./client";

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), {
		status,
		headers: { "content-type": "application/json" },
	});

const clientWith = (fetcher: typeof fetch, overrides = {}) =>
	createDaytonaClient({ apiKey: "test-key", fetch: fetcher, ...overrides });

describe("daytonaConfigFromEnv", () => {
	it("is null without an API key", () => {
		expect(daytonaConfigFromEnv({})).toBeNull();
		expect(daytonaConfigFromEnv({ DAYTONA_API_KEY: "  " })).toBeNull();
	});

	it("reads the key and the optional overrides", () => {
		expect(
			daytonaConfigFromEnv({
				DAYTONA_API_KEY: " key ",
				DAYTONA_API_URL: "https://example.test/api",
				DAYTONA_PROXY_URL: "https://example.test/toolbox",
			}),
		).toEqual({
			apiKey: "key",
			apiUrl: "https://example.test/api",
			proxyUrl: "https://example.test/toolbox",
		});
	});
});

describe("Daytona client", () => {
	it("lists sandboxes from either response shape and finds one by name", async () => {
		const fetcher = vi
			.fn()
			.mockResolvedValueOnce(json({ items: [{ id: "a", name: "host" }] }));
		const client = clientWith(fetcher as unknown as typeof fetch);
		expect(await client.find("host")).toEqual({ id: "a", name: "host" });
		expect(fetcher.mock.calls[0]?.[0]).toBe(
			"https://app.daytona.io/api/sandbox?limit=100",
		);
	});

	it("creates a sandbox with the key and the requested fields", async () => {
		const fetcher = vi
			.fn()
			.mockResolvedValueOnce(json({ id: "s1", state: "creating" }));
		const client = clientWith(fetcher as unknown as typeof fetch);
		const created = await client.create({
			name: "host",
			snapshot: "daytona-vm-medium",
			public: true,
			autoStopInterval: 0,
			autoDeleteInterval: -1,
			labels: { "ytimesy.io/role": "workspace-host" },
		});
		expect(created.id).toBe("s1");
		const [url, init] = fetcher.mock.calls[0] as [string, RequestInit];
		expect(url).toBe("https://app.daytona.io/api/sandbox");
		expect(init.method).toBe("POST");
		expect((init.headers as Record<string, string>).authorization).toBe(
			"Bearer test-key",
		);
		expect(JSON.parse(init.body as string)).toMatchObject({
			name: "host",
			snapshot: "daytona-vm-medium",
			public: true,
			autoStopInterval: 0,
			autoDeleteInterval: -1,
		});
	});

	it("makes the preview port public on request", async () => {
		const fetcher = vi
			.fn()
			.mockResolvedValueOnce(
				json({ id: "s1", state: "started", public: true }),
			);
		const client = clientWith(fetcher as unknown as typeof fetch);
		await expect(client.setPublic("s1", true)).resolves.toMatchObject({
			public: true,
		});
		const [url, init] = fetcher.mock.calls[0] as [string, RequestInit];
		expect(url).toBe("https://app.daytona.io/api/sandbox/s1/public/true");
		expect(init.method).toBe("POST");
	});

	it("treats a missing sandbox on delete as already gone", async () => {
		const fetcher = vi
			.fn()
			.mockResolvedValueOnce(json({ message: "not found" }, 404));
		const client = clientWith(fetcher as unknown as typeof fetch);
		await expect(client.destroy("gone")).resolves.toBeUndefined();
	});

	it("raises the status when an API call fails", async () => {
		const fetcher = vi
			.fn()
			.mockResolvedValueOnce(json({ message: "boom" }, 500));
		const client = clientWith(fetcher as unknown as typeof fetch);
		await expect(client.get("s1")).rejects.toMatchObject({
			name: "DaytonaApiError",
			status: 500,
		});
	});

	it("runs a command through the sandbox's toolbox URL", async () => {
		const fetcher = vi
			.fn()
			.mockResolvedValueOnce(json({ url: "https://toolbox.test/s1" }))
			.mockResolvedValueOnce(json({ exitCode: 0, result: "ok" }));
		const client = clientWith(fetcher as unknown as typeof fetch);
		expect(await client.exec("s1", "node --version", 45_000)).toEqual({
			exitCode: 0,
			result: "ok",
		});
		expect(fetcher.mock.calls[1]?.[0]).toBe(
			"https://toolbox.test/s1/process/execute",
		);
		const init = fetcher.mock.calls[1]?.[1] as RequestInit;
		expect(JSON.parse(init.body as string)).toEqual({
			command: "node --version",
			timeout: 45,
		});
	});

	it("appends the sandbox id when the toolbox URL is a bare proxy base", async () => {
		// The live endpoint answers …/toolbox with no sandbox segment; without
		// the id the execute call lands on /toolbox/process/execute (401).
		const fetcher = vi
			.fn()
			.mockResolvedValueOnce(json({ url: "https://proxy-eu.test/toolbox" }))
			.mockResolvedValueOnce(json({ exitCode: 0, result: "ok" }));
		const client = clientWith(fetcher as unknown as typeof fetch);
		expect(await client.exec("s1", "true")).toEqual({
			exitCode: 0,
			result: "ok",
		});
		expect(fetcher.mock.calls[1]?.[0]).toBe(
			"https://proxy-eu.test/toolbox/s1/process/execute",
		);
	});

	it("caches the toolbox URL for the sandbox's life", async () => {
		const fetcher = vi
			.fn()
			.mockResolvedValueOnce(json({ url: "https://toolbox.test/s1" }))
			.mockResolvedValueOnce(json({ exitCode: 0, result: "" }))
			.mockResolvedValueOnce(json({ exitCode: 0, result: "" }));
		const client = clientWith(fetcher as unknown as typeof fetch);
		await client.exec("s1", "true");
		await client.exec("s1", "true");
		expect(
			fetcher.mock.calls.filter((call) =>
				String(call[0]).endsWith("/toolbox-proxy-url"),
			),
		).toHaveLength(1);
	});

	it("falls back to the proxy path when the toolbox URL endpoint is missing", async () => {
		const fetcher = vi
			.fn()
			.mockResolvedValueOnce(json({ message: "not found" }, 404))
			.mockResolvedValueOnce(json({ exitCode: 0, result: "ok" }));
		const client = clientWith(fetcher as unknown as typeof fetch);
		expect(await client.exec("s1", "true")).toEqual({
			exitCode: 0,
			result: "ok",
		});
		expect(fetcher.mock.calls[1]?.[0]).toBe(
			"https://proxy.app.daytona.io/toolbox/s1/process/execute",
		);
	});

	it("reads the public preview URL for a port", async () => {
		const fetcher = vi.fn().mockResolvedValueOnce(
			json({
				sandboxId: "s1",
				url: "https://8443-s1.proxy.daytona.work",
				token: "t",
			}),
		);
		const client = clientWith(fetcher as unknown as typeof fetch);
		expect(await client.previewUrl("s1", 8443)).toMatchObject({
			url: "https://8443-s1.proxy.daytona.work",
		});
		expect(fetcher.mock.calls[0]?.[0]).toBe(
			"https://app.daytona.io/api/sandbox/s1/ports/8443/preview-url",
		);
	});

	it("downloads a file and answers null when it is missing", async () => {
		const fetcher = vi
			.fn()
			.mockResolvedValueOnce(json({ url: "https://toolbox.test/s1" }))
			.mockResolvedValueOnce(new Response(new Uint8Array([1, 2, 3])))
			.mockResolvedValueOnce(new Response("missing", { status: 404 }));
		const client = clientWith(fetcher as unknown as typeof fetch);
		expect(await client.download("s1", "/tmp/a")).toEqual(
			new Uint8Array([1, 2, 3]),
		);
		expect(await client.download("s1", "/tmp/missing")).toBeNull();
	});

	it("uploads bytes as multipart without overriding the boundary", async () => {
		const fetcher = vi
			.fn()
			.mockResolvedValueOnce(json({ url: "https://toolbox.test/s1" }))
			.mockResolvedValueOnce(json({}));
		const client = clientWith(fetcher as unknown as typeof fetch);
		await client.upload("s1", "/root/a.txt", new TextEncoder().encode("hi"));
		const [url, init] = fetcher.mock.calls[1] as [string, RequestInit];
		expect(url).toBe(
			"https://toolbox.test/s1/files/upload-v2?path=%2Froot%2Fa.txt",
		);
		expect(init.body).toBeInstanceOf(FormData);
	});
});
