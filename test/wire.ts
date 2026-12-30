// The server on this machine every model request of the tests with Auto effort goes to (wire-provider/): it keeps each
// request as it arrived, and answers as OpenAI's Chat Completions and as the judge do. A test says what the models and
// the judge answer, and may hold an answer or a tool back.

import { once } from "node:events";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

/** What a model answers: words, a tool call, or an HTTP error. */
export type Answer =
	| { readonly say: string }
	| { readonly call: string; readonly args: Record<string, unknown> }
	| { readonly status: number };

/** What the judge answers: a level, or an HTTP error. */
export type Judged = { readonly choice: string } | { readonly status: number };

/** A chat request: its model, the level its body asks for, its messages, and how many requests came before it. */
export type Chat = {
	readonly model: string;
	readonly level: string | undefined;
	readonly messages: readonly { readonly role: string; readonly content: unknown }[];
	readonly order: number;
};

/** What the judge was asked about, and how many requests came before it. */
export type Question = { readonly text: string; readonly order: number };

export class WireServer {
	readonly url: string;
	readonly chats: Chat[] = [];
	readonly judged: Question[] = [];
	answer: (chat: Chat) => Answer | Promise<Answer> = () => ({ say: "Done." });
	judge: (text: string) => Judged | Promise<Judged> = () => ({ choice: "low" });
	readonly #server: Server;
	readonly #gates = new Map<string, PromiseWithResolvers<void>>();
	/** The gates a tool waits at or waited at. */
	readonly #reached = new Set<string>();
	readonly #arrived = new Set<() => void>();
	#order = 0;

	private constructor(server: Server) {
		this.#server = server;
		this.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	}

	static async start(): Promise<WireServer> {
		let wire: WireServer | undefined;
		const server = createServer((request, response) => {
			wire!.#receive(request, response).catch((error: unknown) => {
				if (response.headersSent) response.destroy();
				else response.writeHead(599).end(String(error));
			});
		});
		await once(server.listen(0, "127.0.0.1"), "listening");
		wire = new WireServer(server);
		return wire;
	}

	async close(): Promise<void> {
		for (const gate of this.#gates.values()) gate.resolve();
		const closed = once(this.#server.close(), "close");
		this.#server.closeAllConnections();
		await closed;
	}

	/** The address the `wire_wait` tool asks for gate `name`; its answer comes once `release(name)` was called. */
	gate(name: string): string {
		return `${this.url}/gate/${name}`;
	}

	held(name: string): Promise<void> {
		return this.#gateOf(name).promise;
	}

	release(name: string): void {
		this.#gateOf(name).resolve();
	}

	reached(name: string): Promise<void> {
		return this.until(() => this.#reached.has(name));
	}

	/** Resolves once `done` holds, asked again at each request that arrives. */
	async until(done: () => boolean): Promise<void> {
		while (!done()) {
			const { promise, resolve } = Promise.withResolvers<void>();
			this.#arrived.add(resolve);
			await promise;
			this.#arrived.delete(resolve);
		}
	}

	#gateOf(name: string): PromiseWithResolvers<void> {
		const gate = this.#gates.get(name) ?? Promise.withResolvers<void>();
		this.#gates.set(name, gate);
		return gate;
	}

	#wake(): void {
		for (const wake of [...this.#arrived]) wake();
	}

	async #receive(request: IncomingMessage, response: ServerResponse): Promise<void> {
		const { pathname } = new URL(request.url ?? "/", this.url);
		if (pathname.startsWith("/gate/")) {
			const name = pathname.slice("/gate/".length);
			this.#reached.add(name);
			this.#wake();
			await this.held(name);
			response.end("Waited.");
			return;
		}
		const chunks: Buffer[] = [];
		for await (const chunk of request) chunks.push(chunk);
		const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
		const order = this.#order++;
		if (pathname.endsWith("/systemone")) {
			const { request: text } = body.state as { readonly request: string };
			this.judged.push({ text, order });
			this.#wake();
			const judged = await this.judge(text);
			if ("status" in judged) return void response.writeHead(judged.status).end("{}");
			const { choice } = judged;
			const level = { type: "choice", choice, probabilities: { [choice]: 1 }, confidence: 1 };
			response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ answers: { level } }));
			return;
		}
		const chat: Chat = { model: body.model, level: body.reasoning_effort, messages: body.messages, order };
		this.chats.push(chat);
		this.#wake();
		const answer = await this.answer(chat);
		if ("status" in answer) return void response.writeHead(answer.status).end("{}");
		response.writeHead(200, { "content-type": "text/event-stream" }).end(completions(answer));
	}
}

function completions(answer: Exclude<Answer, { readonly status: number }>): string {
	const [delta, finish] =
		"say" in answer
			? [{ role: "assistant", content: answer.say }, "stop"]
			: [
					{
						role: "assistant",
						tool_calls: [
							{
								index: 0,
								id: "call_test",
								type: "function",
								function: { name: answer.call, arguments: JSON.stringify(answer.args) },
							},
						],
					},
					"tool_calls",
				];
	const chunk = (choice: object) => ({
		id: "chat_test",
		object: "chat.completion.chunk",
		model: "test",
		choices: [choice],
	});
	return `${[
		chunk({ index: 0, delta, finish_reason: null }),
		{
			...chunk({ index: 0, delta: {}, finish_reason: finish }),
			usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 },
		},
	]
		.map((each) => `data: ${JSON.stringify(each)}\n\n`)
		.join("")}data: [DONE]\n\n`;
}

/** A request's words, each message's on lines of its own. */
export function wordsOf({ messages }: Chat): string {
	return messages
		.map(({ content }) =>
			typeof content === "string"
				? content
				: ((content ?? []) as readonly { readonly text?: string }[]).map(({ text }) => text ?? "").join("\n"),
		)
		.join("\n");
}
