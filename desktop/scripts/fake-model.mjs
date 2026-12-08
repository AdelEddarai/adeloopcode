/**
 * A scripted OpenAI-compatible model server for the turn check: no key, no
 * network beyond loopback. It answers just enough of the chat-completions
 * protocol for the harness to run a real turn against the local machines:
 *
 * - `GET  /v1/models`            → one model (`fake-model`)
 * - `POST /v1/chat/completions`  → the connection probe's tool call, else a
 *   `read_files` tool call for `hello.txt`, else (once a tool result came
 *   back) a final answer mentioning the marker it read.
 *
 * Streaming SSE and plain JSON are both answered.
 */
import { createServer } from "node:http";

const MARKER = "desktop-turn-marker-7f3a";

/** The chunked tool-call answer for `name` with JSON `args`. */
function toolCallChunks(name, args, modelId) {
	const base = {
		id: "chatcmpl-fake",
		object: "chat.completion.chunk",
		created: 1700000000,
		model: modelId,
	};
	return [
		{
			...base,
			choices: [
				{
					index: 0,
					delta: {
						role: "assistant",
						tool_calls: [
							{
								index: 0,
								id: "call_fake_1",
								type: "function",
								function: { name, arguments: "" },
							},
						],
					},
					finish_reason: null,
				},
			],
		},
		{
			...base,
			choices: [
				{
					index: 0,
					delta: {
						tool_calls: [
							{
								index: 0,
								function: { arguments: JSON.stringify(args) },
							},
						],
					},
					finish_reason: null,
				},
			],
		},
		{
			...base,
			choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
		},
	];
}

function textChunks(text, modelId) {
	const base = {
		id: "chatcmpl-fake",
		object: "chat.completion.chunk",
		created: 1700000000,
		model: modelId,
	};
	return [
		{
			...base,
			choices: [
				{
					index: 0,
					delta: { role: "assistant", content: text },
					finish_reason: null,
				},
			],
		},
		{
			...base,
			choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
		},
	];
}

function sendSse(res, chunks) {
	res.writeHead(200, {
		"content-type": "text/event-stream",
		"cache-control": "no-cache",
	});
	for (const chunk of chunks) res.write(`data: ${JSON.stringify(chunk)}\n\n`);
	res.end("data: [DONE]\n\n");
}

function sendJson(res, body) {
	res.writeHead(200, { "content-type": "application/json" });
	res.end(JSON.stringify(body));
}

export function startFakeModel(options = {}) {
	const delayFirstMs = options.delayFirstMs ?? 0;
	const requests = [];
	let closedEarly = 0;
	let chatCount = 0;
	const server = createServer((req, res) => {
		const url = new URL(req.url ?? "/", "http://127.0.0.1");
		if (req.method === "GET" && url.pathname.endsWith("/models")) {
			sendJson(res, {
				object: "list",
				data: [
					{ id: "fake-model", object: "model", created: 0, owned_by: "fake" },
				],
			});
			return;
		}
		if (req.method !== "POST" || !url.pathname.endsWith("/chat/completions")) {
			res.writeHead(404).end("{}");
			return;
		}
		const chunks = [];
		req.on("data", (chunk) => chunks.push(chunk));
		let responded = false;
		res.on("close", () => {
			if (!responded) closedEarly += 1;
		});
		req.on("end", async () => {
			let body = {};
			try {
				body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
			} catch {}
			requests.push(body);
			chatCount += 1;
			if (chatCount === 1 && delayFirstMs > 0) {
				await new Promise((done) => setTimeout(done, delayFirstMs));
				if (res.writableEnded) return;
			}
			const modelId =
				typeof body.model === "string" ? body.model : "fake-model";
			const messages = Array.isArray(body.messages) ? body.messages : [];
			const toolNames = (Array.isArray(body.tools) ? body.tools : []).map(
				(tool) => tool?.function?.name,
			);
			const hasToolResult = messages.some((m) => m?.role === "tool");

			let answer; // {kind:"tool",name,args} | {kind:"text",text}
			if (toolNames.includes("connection_check")) {
				answer = {
					kind: "tool",
					name: "connection_check",
					args: { value: "ok" },
				};
			} else if (hasToolResult) {
				answer = {
					kind: "text",
					text: `I read the file. It contains the marker ${MARKER}.`,
				};
			} else if (toolNames.includes("read_files")) {
				answer = {
					kind: "tool",
					name: "read_files",
					args: { paths: ["hello.txt"] },
				};
			} else {
				answer = {
					kind: "text",
					text: "No file tool was offered, so I answer directly.",
				};
			}

			if (body.stream) {
				responded = true;
				sendSse(
					res,
					answer.kind === "tool"
						? toolCallChunks(answer.name, answer.args, modelId)
						: textChunks(answer.text, modelId),
				);
				return;
			}
			responded = true;
			sendJson(res, {
				id: "chatcmpl-fake",
				object: "chat.completion",
				created: 1700000000,
				model: modelId,
				choices: [
					{
						index: 0,
						message:
							answer.kind === "tool"
								? {
										role: "assistant",
										content: null,
										tool_calls: [
											{
												id: "call_fake_1",
												type: "function",
												function: {
													name: answer.name,
													arguments: JSON.stringify(answer.args),
												},
											},
										],
									}
								: { role: "assistant", content: answer.text },
						finish_reason: answer.kind === "tool" ? "tool_calls" : "stop",
					},
				],
				usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
			});
		});
	});
	return new Promise((resolve) => {
		server.listen(0, "127.0.0.1", () => {
			const { port } = server.address();
			resolve({
				url: `http://127.0.0.1:${port}/v1`,
				requests,
				get closedEarly() {
					return closedEarly;
				},
				async close() {
					await new Promise((done) => server.close(done));
				},
			});
		});
	});
}

export { MARKER };
