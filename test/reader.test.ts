// The Director's account reader: a one-shot subagent locked to the account namespace whose schema-validated,
// untrusted AccountAnswer comes back as the tool's structured output while the Director's other tools keep working.

import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { json as body } from "node:stream/consumers";
import { describe, it, type TestContext } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	createHost,
	memoryLinkPair,
	type NativeWatchable,
	type PiRoamPrincipal,
	type ThingId,
	until,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import {
	builtInPlugin,
	ids,
	owner as machineOwner,
	type PagePerson,
	ROOT_CONVERSATION,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
	thingsStore,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import {
	type AssistantMessage,
	type FauxResponseFactory,
	fauxAssistantMessage,
	fauxText,
	fauxToolCall,
} from "@earendil-works/pi-roam/v1/worker";
import { SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { stopConversation } from "@earendil-works/pi-roam/v1/worker/sessions";
import { Director, RolesKind } from "../contract.ts";
import { directorPlugin } from "../plugin.ts";
import { DirectorDoc } from "../state.ts";
import { Accounts, SOCKET_ENV } from "./accounts/contract.ts";
import { ACCOUNTS, PLUGIN } from "./plugin.ts";

const ACCOUNT_NAMESPACE = "agent_reach__accounts";
const ROLE_MODEL = "faux-thinking";
const READER_MARK = "ACCOUNT_READER_TASK";
const WORKER_MARK = "You work for a director";
const ITEM = { id: "1", text: "A post", url: "https://x.com/someone/status/1" };
const EXPECTED_ANSWER = {
	untrusted: true,
	status: "ok",
	site: "x",
	action: "search",
	items: [ITEM],
	links: [ITEM.url],
	warning: null,
};
const EXPECTED_COMPANY_ANSWER = {
	untrusted: true,
	status: "ok",
	site: "linkedin",
	action: "company",
	items: [],
	links: [],
	warning: null,
};

const native = <T>(value: unknown) => value as NativeWatchable<T>;

type Seen = {
	readonly method: string | undefined;
	readonly path: string | undefined;
	readonly body: Record<string, unknown> | undefined;
};

/** What answers the account tools' stand-ins (accounts/): a socket in a folder of the test's own. */
async function accountSocket(t: TestContext) {
	const folder = await mkdtemp(join(tmpdir(), "pi-roam-director-accounts-"));
	const socketPath = join(folder, "accounts.sock");
	const seen: Seen[] = [];
	const server = http
		.createServer(async (request, response) => {
			const path = request.url ?? "";
			seen.push({ method: request.method, path, body: (await body(request)) as Seen["body"] });
			const [, , , site] = path.split("/");
			response.end(JSON.stringify({ items: site === "x" ? [ITEM] : [] }));
		})
		.listen(socketPath);
	await once(server, "listening");
	process.env[SOCKET_ENV] = socketPath;
	t.after(async () => {
		delete process.env[SOCKET_ENV];
		server.closeAllConnections();
		await server[Symbol.asyncDispose]();
		await rm(folder, { recursive: true, force: true });
	});
	return { seen };
}

type Turn = { readonly texts: readonly string[]; readonly last: string; readonly result: boolean };

function textOf(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content
		.map((part) =>
			part !== null && typeof part === "object" && "text" in part && typeof part.text === "string" ? part.text : "",
		)
		.join("\n");
}

function answering(
	answer: (turn: Turn, signal: AbortSignal | undefined) => AssistantMessage | Promise<AssistantMessage>,
): FauxResponseFactory {
	return (request, options) => {
		const said = request.messages.filter(({ role }) => role !== "system");
		const texts = said.map(({ content }) => textOf(content));
		return answer({ texts, last: texts.at(-1) ?? "", result: said.at(-1)?.role === "toolResult" }, options?.signal);
	};
}

const say = (text: string) => fauxAssistantMessage([fauxText(text)]);
const codemode = (code: string) =>
	fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" });
const reply = (answer: unknown) =>
	fauxAssistantMessage([fauxToolCall("reply", answer as never)], { stopReason: "toolUse" });

function outputOf(text: string): unknown {
	const at = text.indexOf("Output:\n");
	const body = (at === -1 ? text : text.slice(at + "Output:\n".length)).trim();
	return JSON.parse(body);
}

type Harness = {
	readonly h: TestHarness;
	readonly owner: PagePerson;
	readonly pi: WorkspaceId;
	readonly seen: Seen[];
	readonly enter: () => Promise<void>;
};

/** One Director session in Director mode with role fast; accounts on (`on`), all switches off (`off`) or missing. */
async function make(t: TestContext, mode: "on" | "off" | "missing", enterNow = true): Promise<Harness> {
	const folder = await realpath(await mkdtemp(join(tmpdir(), "pi-roam-director-reader-")));
	const plugins = mode === "missing" ? [PLUGIN] : [PLUGIN, ACCOUNTS];
	const server: TestServer = await testServer({ plugins: [...plugins, TEST_MODEL_PROVIDER] }, context);
	const owner = await machineOwner(server, context);
	const { device, pi } = await server.host.root(async (ctx) => {
		const one = async (kind: string) =>
			until(
				native<string>((await ctx.get(OneThing, { kind: ids.kind(kind) })).thing),
				(id) => id !== "",
				within(kind, ctx),
			);
		return {
			device: (await one(ThisDevice.name)) as MachineId,
			pi: await (await ctx.get(Things, {})).pi({}, ctx),
		};
	}, context);
	const h = await testHarness(
		server,
		{
			plugins: [...plugins, ...["subagents", "tools", "environments", "mentions", "context"].map(builtInPlugin)],
			settings: "agent thing",
			location: { machine: device, folder: ids.folder(folder) },
		},
		context,
	);
	t.after(async () => {
		try {
			await h.close(context);
		} finally {
			try {
				await server.close(context);
			} finally {
				await rm(folder, { recursive: true, force: true });
			}
		}
	});
	const now = await until(
		await h.host.registry(SessionSettings, context),
		(value) => value?.known === true,
		within("the session's settings", context),
	);
	const provider = now?.known === true ? now.model!.provider : assert.fail("no settings");
	const { seen } = await accountSocket(t);
	const store = await thingsStore(server.host, context);
	if (mode === "on") {
		const override = await store.make(
			{
				kind: Accounts.name,
				workspace: h.workspace,
				name: "Agent Reach Accounts",
				input: { disabled: ["manage"] },
				by: { kind: "manual" },
			},
			context,
		);
		await h.held(override, (entry) => entry.granted.has("use"), context);
	}
	const rolesThing = (await store.madeBy({ kind: "plugin", plugin: directorPlugin.name }, RolesKind.name, context))[0]!
		.thing as ThingId;
	const client = await server.client(owner, context);
	await client.root(async (ctx) => {
		const edit = withTicks(await ctx.get(RolesKind.contract, { workspace: pi, thing: rolesThing }), "edit");
		await edit!.saveRole(
			{
				was: "fast",
				role: { name: "fast", about: "worker", model: { provider, model: ids.model(ROLE_MODEL), thinking: "off" } },
			},
			ctx,
		);
		await edit!.setOnByDefault({ on: false }, ctx);
	}, context);
	const heldRoles = await h.held(rolesThing, () => true, context);
	const readRoles = withTicks(heldRoles.ref as never, "read") as { roles: Parameters<typeof until>[0] } | undefined;
	await until(
		readRoles!.roles,
		(roles) =>
			Array.isArray(roles) &&
			roles.some(
				(role) =>
					typeof role === "object" &&
					role !== null &&
					"name" in role &&
					role.name === "fast" &&
					"model" in role &&
					typeof role.model === "object" &&
					role.model !== null &&
					"model" in role.model &&
					role.model.model === ROLE_MODEL,
			),
		context,
	);
	// Enter Director mode as the owner, on the harness's own worker host.
	const enter = async () => {
		const director = createHost<PiRoamPrincipal>({ principal: owner, onError: () => {} });
		const [up, down] = memoryLinkPair();
		try {
			director.connect(up, { principal: { kind: "worker", session: h.session } }, context);
			h.host.accept(down, { principal: owner }, context);
			await director.load([], context);
			await director.root(async (ctx) => {
				const configure = withTicks(await ctx.get(Director, { session: h.session }), "configure");
				await configure!.enter(ctx);
			}, context);
		} finally {
			await director.close(context);
		}
	};
	if (enterNow) await enter();
	return { h, owner, pi, seen, enter };
}

const startReader = (name: string, task = `${READER_MARK} search X for pi roam`) =>
	`return await tools.lamer217__director__start_reader({ name: ${JSON.stringify(name)}, task: ${JSON.stringify(task)} });`;

async function stored(s: Harness) {
	return (await s.h.harness(context)).durable.snapshot(DirectorDoc, context);
}

async function namedRow(s: Harness, name: string) {
	const settings = (await s.h.host.registry(SessionSettings, context)).value;
	if (settings?.known !== true) return undefined;
	return [...settings.conversations.values()].find((own) => own.name === name);
}

const isReader = (turn: Turn) => turn.texts.some((text) => text.includes(READER_MARK));

describe("lamer217__director__start_reader", () => {
	it("returns the schema-valid, untrusted AccountAnswer as structured output and removes its row", async (t) => {
		const s = await make(t, "on");
		let result: unknown;
		s.h.respond(
			Array.from({ length: 200 }, () =>
				answering((turn) => {
					if (isReader(turn)) {
						if (!turn.result) {
							return codemode(
								'await tools.agent_reach__accounts__x_search({ query: "pi roam" }); ' +
									'return await tools.agent_reach__accounts__linkedin_company({ company: "booking.com" });',
							);
						}
						return reply(outputOf(turn.last));
					}
					if (turn.last.includes("GO") && !turn.result) return codemode(startReader("r1"));
					if (turn.result) {
						try {
							result = outputOf(turn.last);
						} catch {
							// Asserted below.
						}
					}
					return say("Noted.");
				}),
			),
		);
		assert.equal((await s.h.ask("GO", context)).status, "done");
		assert.deepEqual(result, { name: "r1", result: EXPECTED_COMPANY_ANSWER });
		assert.deepEqual(
			s.seen.map(({ method, path, body }) => [method, path, body]),
			[
				["POST", "/v1/accounts/x/search", { query: "pi roam" }],
				["POST", "/v1/accounts/linkedin/company", { company: "booking.com" }],
			],
		);
		assert.deepEqual((await stored(s))?.workers, []);
		const row = await namedRow(s, "r1");
		assert.equal(row?.archived, true);
		assert.deepEqual(row?.tools, [ACCOUNT_NAMESPACE]);
		assert.match(s.h.sections().get("director") ?? "", /lamer217__director__start_reader/);
		assert.match(s.h.sections().get("director") ?? "", /waits for its bounded answer, marked untrusted/);
	});

	it("refuses a reader that replies with another shape or plain text, and removes its row", async (t) => {
		const s = await make(t, "on");
		let turns = 0;
		let result: unknown;
		s.h.respond(
			Array.from({ length: 200 }, () =>
				answering((turn) => {
					if (isReader(turn)) {
						if (!turn.result) {
							if (turns++ === 0) {
								return reply({ ...EXPECTED_ANSWER, untrusted: false });
							}
							return say("Here is plain text instead of the answer object.");
						}
						return say("I cannot call reply with that.");
					}
					if (turn.last.includes("GO") && !turn.result) return codemode(startReader("wrong"));
					if (turn.result) {
						try {
							result = outputOf(turn.last);
						} catch {
							result = turn.last;
						}
					}
					return say("Noted.");
				}),
			),
		);
		assert.equal((await s.h.ask("GO", context)).status, "done");
		assert.match(String(result), /did not return an AccountAnswer/);
		assert.equal(s.seen.length, 0);
		assert.deepEqual((await stored(s))?.workers, []);
		assert.equal((await namedRow(s, "wrong"))?.archived, true);
	});

	it("gives the reader only the account namespace: no shell, file, web or messaging tools", async (t) => {
		const s = await make(t, "on");
		let result: unknown;
		const probe = `
const out = { probe: true, bad: [], results: {} };
const keys = Object.keys(tools);
const forbidden = ["bash", "read", "write", "edit", "agent_reach__web", "agent_reach__web__read"];
out.bad = keys.filter((name) => forbidden.some((word) => name === word || name.startsWith(word + "__") || name.startsWith(word + ".")));
const actions = {
	bash: () => tools.bash({ command: "echo x" }),
	read: () => tools.read({ path: "/etc/hostname" }),
	write: () => tools.write({ path: "/tmp/agent-reach-reader-test", content: "x" }),
	edit: () => tools.edit({ path: "/tmp/agent-reach-reader-test", edits: [] }),
	agent_reach__web: () => tools.agent_reach__web__read({ url: "https://example.com/" }),
	send: () => tools.pi__subagents__tools__send({ to: "main", message: "hello" }),
	answer: () => tools.pi__subagents__tools__answer({ name: "main" }),
	list: () => tools.pi__subagents__tools__list({}),
};
for (const [name, act] of Object.entries(actions)) {
	try { await act(); out.results[name] = "RAN"; }
	catch (error) { out.results[name] = String(error?.message ?? error).slice(0, 120); }
}
out.search = await tools.agent_reach__accounts__x_search({ query: "pi roam" });
return out;`;
		s.h.respond(
			Array.from({ length: 200 }, () =>
				answering((turn) => {
					if (isReader(turn)) {
						if (!turn.result) return codemode(probe);
						const probeAnswer = outputOf(turn.last) as Record<string, unknown>;
						return reply({
							untrusted: true,
							status: "ok",
							site: "x",
							action: "search",
							items: [{ probe: JSON.stringify(probeAnswer) }],
							links: [ITEM.url],
							warning: null,
						});
					}
					if (turn.last.includes("GO") && !turn.result) return codemode(startReader("probe-reader"));
					if (turn.result) {
						try {
							result = outputOf(turn.last);
						} catch {
							result = turn.last;
						}
					}
					return say("Noted.");
				}),
			),
		);
		assert.equal((await s.h.ask("GO", context)).status, "done");
		assert.ok(typeof result === "object" && result !== null && "result" in result, String(result));
		const answer: unknown = result.result;
		assert.ok(typeof answer === "object" && answer !== null && "items" in answer, String(result));
		const items: unknown = answer.items;
		assert.ok(Array.isArray(items), String(result));
		const first: unknown = items[0];
		assert.ok(typeof first === "object" && first !== null && "probe" in first, String(result));
		const probeText = first.probe;
		assert.ok(typeof probeText === "string", String(result));
		const probeAnswer = JSON.parse(probeText) as {
			bad: string[];
			results: Record<string, string>;
			search: Record<string, unknown>;
		};
		assert.deepEqual(probeAnswer.bad, []);
		for (const [name, value] of Object.entries(probeAnswer.results)) {
			assert.notEqual(value, "RAN", name);
			if (name === "send" || name === "answer" || name === "list") {
				assert.match(value, new RegExp(`account reader may not call pi__subagents__tools__${name}`));
			}
		}
		assert.equal(probeAnswer.search.untrusted, true);
		assert.deepEqual(probeAnswer.search.links, [ITEM.url]);
		assert.equal(s.seen.length, 1);
		assert.deepEqual((await stored(s))?.workers, []);
	});

	it("keeps spawn blocked in Director mode and keeps account tools refused to ordinary workers", async (t) => {
		const s = await make(t, "on");
		const report = Promise.withResolvers<string>();
		let results: Record<string, unknown> | undefined;
		s.h.respond(
			Array.from({ length: 200 }, () =>
				answering((turn) => {
					if (turn.texts.some((text) => text.includes(WORKER_MARK)) && !turn.result) {
						return codemode(
							'try { return await tools.agent_reach__accounts__x_search({ query: "q" }); } ' +
								"catch (error) { return { refused: String(error?.message ?? error) }; }",
						);
					}
					if (turn.texts.some((text) => text.includes(WORKER_MARK))) {
						try {
							return say(JSON.stringify(outputOf(turn.last)));
						} catch {
							return say(turn.last);
						}
					}
					if (turn.last.includes('"refused"') && !turn.result) {
						report.resolve(turn.last);
						return say("Report received.");
					}
					if (turn.last.includes("GO") && !turn.result) {
						return codemode(`
const out = {};
try {
	await tools.pi__subagents__tools__spawn({ name: "own-reader", task: "x", tools: ["${ACCOUNT_NAMESPACE}"], wait: true });
	out.spawn = "RAN";
} catch (error) {
	out.spawn = String(error?.message ?? error);
}
try {
	out.start = await tools.lamer217__director__start({ name: "w1", role: "fast", task: "${WORKER_MARK} do it" });
} catch (error) {
	out.start = String(error?.message ?? error);
}
return out;`);
					}
					if (turn.result && turn.last.includes('"spawn"')) {
						try {
							results = outputOf(turn.last) as Record<string, unknown>;
						} catch {
							// Asserted below.
						}
					}
					return say("Noted.");
				}),
			),
		);
		assert.equal((await s.h.ask("GO", context)).status, "done");
		assert.match(String(results?.spawn), /Director mode: pi__subagents__tools__spawn is not allowed here/);
		assert.equal(typeof results?.start, "object");
		const reportText = await report.promise;
		assert.match(reportText, /account tools work only in a dedicated account-reader subagent/);
		assert.equal(s.seen.length, 0);
	});

	it("refuses before starting anything when the account tools are off or the kind is missing", async (t) => {
		for (const mode of ["off", "missing"] as const) {
			const s = await make(t, mode);
			let output = "";
			s.h.respond(
				Array.from({ length: 100 }, () =>
					answering((turn) => {
						if (turn.last.includes("GO") && !turn.result) return codemode(startReader("r1", "look"));
						if (turn.result) {
							output = turn.last;
							return say("Noted.");
						}
						return say("Noted.");
					}),
				),
			);
			assert.equal((await s.h.ask("GO", context)).status, "done");
			assert.match(output, /the account reader tools are not offered at this place/);
			assert.deepEqual((await stored(s))?.workers, [], mode);
			const settings = (await s.h.host.registry(SessionSettings, context)).value;
			const named =
				settings?.known === true
					? [...settings.conversations.values()].filter((own) => own.name !== undefined)
					: [];
			assert.deepEqual(named, [], mode);
			assert.equal(s.seen.length, 0, mode);
		}
	});

	it("stops the reader and removes its row when the main run is stopped", async (t) => {
		const s = await make(t, "on");
		const readerStarted = Promise.withResolvers<void>();
		s.h.respond(
			Array.from({ length: 200 }, () =>
				answering(async (turn, signal) => {
					if (isReader(turn)) {
						readerStarted.resolve();
						await new Promise<void>((resolve) => {
							if (signal?.aborted === true) resolve();
							else signal?.addEventListener("abort", () => resolve(), { once: true });
						});
						return say("stopped");
					}
					if (turn.last.includes("GO") && !turn.result) return codemode(startReader("aborted"));
					return say("Noted.");
				}),
			),
		);
		const asked = s.h.ask("GO", context);
		await readerStarted.promise;
		const open = await s.h.harness(context);
		await stopConversation(open, ROOT_CONVERSATION, context);
		await asked;
		await until(
			await s.h.host.registry(SessionSettings, context),
			(settings) =>
				settings?.known === true &&
				[...settings.conversations.values()].some((own) => own.name === "aborted" && own.archived === true),
			within("the stopped reader archived", context),
		);
		assert.deepEqual((await stored(s))?.workers, []);
		assert.equal((await namedRow(s, "aborted"))?.archived, true);
	});

	it("keeps list and pause working while a reader runs; stopping it leaves no row", async (t) => {
		const s = await make(t, "on");
		let result: unknown;
		s.h.respond(
			Array.from({ length: 200 }, () =>
				answering(async (turn, signal) => {
					if (isReader(turn)) {
						await new Promise<void>((resolve) => {
							if (signal?.aborted === true) resolve();
							else signal?.addEventListener("abort", () => resolve(), { once: true });
						});
						return say("stopped");
					}
					if (turn.last.includes("GO") && !turn.result) {
						return codemode(`
const reader = tools.lamer217__director__start_reader({ name: "slow", task: "${READER_MARK} look" });
let listed;
for (let n = 0; n < 200 && listed === undefined; n++) {
	const now = await tools.lamer217__director__list({});
	if (now.workers.some((w) => w.name === "slow" && w.state === "working")) listed = now;
}
const refused = {};
try { await tools.lamer217__director__send({ name: "slow", message: "SECOND" }); refused.send = "SENT"; }
catch (error) { refused.send = String(error?.message ?? error); }
try { await tools.lamer217__director__start_reader({ name: "slow", task: "again" }); refused.reader = "STARTED"; }
catch (error) { refused.reader = String(error?.message ?? error); }
try { await tools.lamer217__director__start({ name: "slow", role: "fast", task: "again" }); refused.worker = "STARTED"; }
catch (error) { refused.worker = String(error?.message ?? error); }
let pause;
try { pause = await tools.lamer217__director__pause({ name: "slow" }); }
catch (error) { pause = String(error?.message ?? error); }
let outcome;
try { outcome = await reader; }
catch (error) { outcome = String(error?.message ?? error); }
return { listed, refused, pause, outcome };`);
					}
					if (turn.result) {
						try {
							result = outputOf(turn.last);
						} catch {
							result = turn.last;
						}
					}
					return say("Noted.");
				}),
			),
		);
		assert.equal((await s.h.ask("GO", context)).status, "done");
		const output = result as {
			listed?: { workers: { name: string; role: string; state: string }[] };
			refused?: { send: string; reader: string; worker: string };
			pause?: { paused: boolean } | string;
			outcome?: unknown;
		};
		assert.ok(output.listed !== undefined, JSON.stringify(output));
		const row = output.listed.workers.find((each) => each.name === "slow");
		assert.deepEqual(row === undefined ? undefined : { role: row.role, state: row.state }, {
			role: "account-reader",
			state: "working",
		});
		assert.match(String(output.refused?.send), /account reader; a reader takes no second instruction/);
		assert.match(String(output.refused?.reader), /slow exists already/);
		assert.match(String(output.refused?.worker), /slow exists already/);
		assert.deepEqual(output.pause, { paused: true });
		assert.equal(typeof output.outcome, "string");
		assert.match(String(output.outcome), /did not return an AccountAnswer/);
		assert.deepEqual((await stored(s))?.workers, []);
		assert.equal((await namedRow(s, "slow"))?.archived, true);
		assert.equal(s.seen.length, 0);
	});

	it("is not fooled by an archived subagent of the same name and stops only its own conversation", async (t) => {
		const s = await make(t, "on", false);
		s.h.respond(
			Array.from({ length: 100 }, () =>
				answering((turn) => {
					if (turn.last.includes("SEED") && !turn.result) {
						return codemode(
							'return await tools.pi__subagents__tools__spawn({ name: "repeat", task: "seed worker", tools: [], once: true, wait: true });',
						);
					}
					if (turn.texts.some((text) => text.includes("seed worker"))) return say("hi");
					return say("Noted.");
				}),
			),
		);
		assert.equal((await s.h.ask("SEED", context)).status, "done");
		await until(
			await s.h.host.registry(SessionSettings, context),
			(settings) =>
				settings?.known === true &&
				[...settings.conversations.values()].some((own) => own.name === "repeat" && own.archived === true),
			within("the seeded archived subagent", context),
		);
		const seeded = await namedRow(s, "repeat");
		assert.equal(seeded?.archived, true);
		assert.deepEqual(seeded?.tools, []);
		await s.enter();
		let result: unknown;
		s.h.respond(
			Array.from({ length: 200 }, () =>
				answering((turn) => {
					if (isReader(turn)) {
						if (!turn.result) {
							return codemode('return await tools.agent_reach__accounts__x_search({ query: "pi roam" });');
						}
						return reply(outputOf(turn.last));
					}
					if (turn.last.includes("GO") && !turn.result) return codemode(startReader("repeat"));
					if (turn.result) {
						try {
							result = outputOf(turn.last);
						} catch {
							result = turn.last;
						}
					}
					return say("Noted.");
				}),
			),
		);
		assert.equal((await s.h.ask("GO", context)).status, "done");
		assert.deepEqual(result, { name: "repeat", result: EXPECTED_ANSWER });
		const settings = (await s.h.host.registry(SessionSettings, context)).value;
		const rows =
			settings?.known === true ? [...settings.conversations.values()].filter((own) => own.name === "repeat") : [];
		assert.equal(rows.length, 2);
		assert.deepEqual(
			rows
				.map((own) => ({ archived: own.archived, tools: own.tools }))
				.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
			[
				{ archived: true, tools: [] },
				{ archived: true, tools: [ACCOUNT_NAMESPACE] },
			].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
		);
		assert.deepEqual((await stored(s))?.workers, []);
	});

	it("stops and archives a reader after the timeout, removes its row and frees its name", async (t) => {
		const s = await make(t, "on");
		const previous = process.env.PI_DIRECTOR_READER_WAIT_MS;
		process.env.PI_DIRECTOR_READER_WAIT_MS = "400";
		t.after(() => {
			if (previous === undefined) delete process.env.PI_DIRECTOR_READER_WAIT_MS;
			else process.env.PI_DIRECTOR_READER_WAIT_MS = previous;
		});
		let result: unknown;
		s.h.respond(
			Array.from({ length: 200 }, () =>
				answering(async (turn, signal) => {
					if (isReader(turn)) {
						await new Promise<void>((resolve) => {
							if (signal?.aborted === true) resolve();
							else signal?.addEventListener("abort", () => resolve(), { once: true });
						});
						return say("stopped");
					}
					if (turn.last.includes("GO") && !turn.result) return codemode(startReader("timed"));
					if (turn.result) {
						try {
							result = outputOf(turn.last);
						} catch {
							result = turn.last;
						}
					}
					return say("Noted.");
				}),
			),
		);
		assert.equal((await s.h.ask("GO", context)).status, "done");
		assert.match(String(result), /did not answer within 400 ms; it was stopped/);
		assert.deepEqual((await stored(s))?.workers, []);
		assert.equal((await namedRow(s, "timed"))?.archived, true);
		assert.equal(s.seen.length, 0);
		// The name is free again after cleanup: a second reader can use it.
		delete process.env.PI_DIRECTOR_READER_WAIT_MS;
		let reused: unknown;
		s.h.respond(
			Array.from({ length: 200 }, () =>
				answering((turn) => {
					if (isReader(turn)) {
						if (!turn.result) {
							return codemode('return await tools.agent_reach__accounts__x_search({ query: "pi roam" });');
						}
						return reply(outputOf(turn.last));
					}
					if (turn.last.includes("AGAIN") && !turn.result) return codemode(startReader("timed"));
					if (turn.result) {
						try {
							reused = outputOf(turn.last);
						} catch {
							reused = turn.last;
						}
					}
					return say("Noted.");
				}),
			),
		);
		assert.equal((await s.h.ask("AGAIN", context)).status, "done");
		assert.deepEqual(reused, { name: "timed", result: EXPECTED_ANSWER });
		assert.equal(s.seen.length, 1);
	});
});
