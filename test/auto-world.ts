// A session in Director mode with roles of a test's, on a test server with an in-process worker: every model request goes
// through Pi's own request code to the test's wire server. With Auto effort beside Director, or without it.

import assert from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	bool,
	BACKGROUND_CONTEXT as context,
	createHost,
	memoryLinkPair,
	method,
	type NativeWatchable,
	nul,
	obj,
	opt,
	type PiRoamPrincipal,
	plugin,
	type Reference,
	Session,
	SessionId,
	type ThingId,
	until,
	uuidv7,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import {
	ConversationKey,
	conversationId,
	conversationKey,
	type ModelChoice,
	ThinkingLevel,
} from "@earendil-works/pi-roam/v1/harness";
import type { ProviderId } from "@earendil-works/pi-roam/v1/providers";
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
import { AgentDoc } from "@earendil-works/pi-roam/v1/worker";
import { SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { AutoWork } from "../auto-effort/contract.worker.ts";
import { EffortStatus } from "../auto-effort/effort.ts";
import { type Role, RolesKind } from "../contract.ts";
import type { Effort } from "../effort.ts";
import { DirectorDoc } from "../state.ts";
import { MAIN_MODEL, makeModels, WORKER_MODEL } from "./models.ts";
import { ACCOUNTS, AUTO, PLUGIN, WIRE } from "./plugin.ts";
import { type Answer, type Chat, WireServer } from "./wire.ts";
import { WAIT_TOOL } from "./wire-provider/contract.ts";

const MAIN = ROOT_CONVERSATION;

/** What Auto effort's thinking menu calls: `AutoEffort` of its `contract.ts`, which is no part of its `api/`. */
const AutoMenu = plugin("lamer217.auto-effort").remote("effort", {
	version: 1,
	params: { session: SessionId, conversation: ConversationKey },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: { status: EffortStatus },
	methods: { setAuto: method(obj({ auto: bool(), level: opt(ThinkingLevel) }), nul()) },
	ticks: { read: { gives: ["status"] }, configure: { gives: ["setAuto"] } },
});

export type Started = {
	readonly name: string;
	readonly role: string;
	readonly model: ModelChoice;
	readonly conversation: ConversationKey;
	readonly effort: Effort;
};
export type Listed = {
	readonly workers: readonly { readonly name: string; readonly state: string; readonly effort: Effort }[];
	readonly free: number;
};

type Made = {
	readonly wire: WireServer;
	readonly folder: string;
	readonly t: TestServer;
	readonly h: TestHarness;
	readonly owner: PagePerson;
	readonly pi: WorkspaceId;
	readonly settings: ThingId;
	readonly provider: ProviderId;
};

export class AutoWorld {
	readonly wire: WireServer;
	readonly h: TestHarness;
	readonly #made: Made;
	/** What a worker's model answers. */
	work: (chat: Chat) => Answer | Promise<Answer> = () => ({ say: "Done." });
	/** What an account reader's model answers, which is the main agent's. */
	read: (chat: Chat) => Answer | Promise<Answer> = () => ({ say: "Done." });
	#script: string | undefined;

	private constructor(made: Made) {
		this.#made = made;
		this.wire = made.wire;
		this.h = made.h;
		this.wire.answer = (chat) => {
			if (chat.model !== MAIN_MODEL) return this.work(chat);
			if (isReader(chat)) return this.read(chat);
			const code = this.#script;
			this.#script = undefined;
			return code === undefined ? { say: "Noted." } : { call: "codemode", args: { code } };
		};
	}

	/**
	 * `auto`: Auto effort's folder; `null`: without it. `accounts`: with the stand-ins of Agent Reach's account tools.
	 * The roles are `good` on Auto and `fast`, both at Medium.
	 */
	static async make({
		auto = AUTO,
		accounts = false,
	}: {
		auto?: string | null;
		accounts?: boolean;
	} = {}): Promise<AutoWorld> {
		const wire = await WireServer.start();
		const folder = await realpath(await mkdtemp(join(tmpdir(), "pi-roam-director-auto-")));
		const plugins = [PLUGIN, WIRE, ...(auto === null ? [] : [auto]), ...(accounts ? [ACCOUNTS] : [])];
		const t = await testServer({ plugins: [...plugins, TEST_MODEL_PROVIDER] }, context);
		const owner = await machineOwner(t, context);
		const { device, settings, pi } = await t.host.root(async (ctx) => {
			const one = async (kind: string) =>
				until(
					(await ctx.get(OneThing, { kind: ids.kind(kind) })).thing as NativeWatchable<string>,
					(id) => id !== "",
					within(kind, ctx),
				);
			return {
				device: (await one(ThisDevice.name)) as MachineId,
				settings: (await one(RolesKind.name)) as ThingId,
				pi: await (await ctx.get(Things, {})).pi({}, ctx),
			};
		}, context);
		const provider = await makeModels(t, wire, { workspace: pi, person: owner.person });
		const h = await testHarness(
			t,
			{
				plugins: [
					...plugins,
					...["providers", "subagents", "tools", "environments", "mentions", "context"].map(builtInPlugin),
				],
				settings: "agent thing",
				location: { machine: device, folder: ids.folder(folder) },
			},
			context,
		);
		const world = new AutoWorld({ wire, folder, t, h, owner, pi, settings, provider });
		if (accounts) {
			const store = await thingsStore(t.host, context);
			const input = { disabled: ["manage"] };
			const made = await store.make(
				{
					kind: ids.kind("agent-reach.accounts"),
					workspace: h.workspace,
					name: "Accounts",
					input,
					by: { kind: "manual" },
				},
				context,
			);
			await h.held(made, (entry) => entry.granted.has("use"), context);
		}
		await world.pick(MAIN, { ...world.model("low"), model: ids.model(MAIN_MODEL) });
		await world.saveRole({ name: "good", about: "Judgement", model: world.model("medium"), auto: true });
		await world.saveRole({ name: "fast", about: "Small jobs", model: world.model("medium") });
		await (await h.harness(context)).durable.commit(async (tx) => {
			Object.assign(await tx.doc(DirectorDoc), { main: MAIN, decided: true });
		}, context);
		return world;
	}

	async close(): Promise<void> {
		const { wire, h, t, folder } = this.#made;
		// Answers still held back end first, so nothing waits for them.
		await wire.close();
		await h.close(context);
		await t.close(context);
		await rm(folder, { recursive: true, force: true });
	}

	/** The roles' model at `thinking`. */
	model(thinking: ThinkingLevel): ModelChoice {
		return { provider: this.#made.provider, model: ids.model(WORKER_MODEL), thinking };
	}

	/** Saves `role` as the owner does, and waits until the session's agents see it so. */
	async saveRole(role: Role): Promise<void> {
		const { t, h, owner, pi, settings } = this.#made;
		const same = (each: Role) => each.name === role.name && JSON.stringify(each) === JSON.stringify(role);
		await (await t.client(owner, context)).root(async (ctx) => {
			const params = { workspace: pi, thing: settings as never };
			const edit = withTicks(await ctx.get(RolesKind.contract, params), "edit")!;
			const was = (await until(edit.roles as NativeWatchable<readonly Role[]>, () => true, ctx)).some(
				({ name }) => name === role.name,
			);
			await edit.saveRole({ ...(was ? { was: role.name } : {}), role }, ctx);
		}, context);
		const held = await h.held(settings, () => true, context);
		// The harness keeps held things of every kind in one list, untyped.
		const read = withTicks(held.ref as unknown as Reference<typeof RolesKind.contract>, "read")!;
		await until(
			read.roles as NativeWatchable<readonly Role[]>,
			(roles) => roles.some(same),
			within("the role", context),
		);
	}

	/** What script `code` of the main agent answers; a refusal rejects with its text. */
	async direct<T>(code: string): Promise<T> {
		await this.idle(MAIN);
		const results = () =>
			this.wire.chats
				.filter(({ model }) => model === MAIN_MODEL)
				.map(({ messages }) => messages.filter(({ role }) => role === "tool"));
		const before = results().at(-1)?.length ?? 0;
		this.#script = `try { return { answer: await (async () => { ${code} })() }; } catch (error) { return { error: String(error) }; }`;
		assert.equal((await this.h.ask("Go on.", context)).status, "done");
		// Not the last message: a worker's report may have joined the run by then.
		const text = String(results().at(-1)?.[before]?.content);
		const { answer, error } = JSON.parse(text.slice(text.indexOf("{"))) as { answer: T; error?: string };
		if (error !== undefined) throw new Error(error);
		return answer;
	}

	start(name: string, task: string, role = "good"): Promise<Started> {
		return this.direct(`return await ${startCall(name, task, role)}`);
	}

	send(name: string, message: string): Promise<{ readonly sent: true; readonly resumed: boolean }> {
		return this.direct(`return await ${sendCall(name, message)}`);
	}

	/** The one worker's effort as `list` says it. */
	async effort(name: string): Promise<Effort> {
		const { workers } = await this.direct<Listed>("return await tools.lamer217__director__list({})");
		return workers.find((each) => each.name === name)?.effort ?? assert.fail(`no worker ${name}`);
	}

	/** The conversation of worker `name`. */
	async named(name: string): Promise<ConversationKey> {
		const now = (await this.h.host.registry(SessionSettings, context)).value;
		for (const [key, own] of now?.known === true ? now.conversations : []) if (own.name === name) return key;
		return assert.fail(`no worker ${name}`);
	}

	/** Has the workers wait at gate `name` in their next run, until it is released. */
	hold(name: string): void {
		this.work = ({ messages }) =>
			messages.at(-1)?.role === "tool" ? { say: "Done." } : { call: WAIT_TOOL, args: { url: this.wire.gate(name) } };
	}

	/** Sends `text` to `conversation` as a person in its own view. */
	async person(text: string, conversation: ConversationKey) {
		const { h, owner } = this.#made;
		const open = await h.harness(context);
		const author = { kind: "person", person: owner.person, name: owner.name } as const;
		const id = await open.submit(conversation, { text, requestId: uuidv7(), author }, context);
		return (await open.durable.submission(id, context))!;
	}

	/** Chooses `model` for `conversation` as the page's controls do. */
	async pick(conversation: ConversationKey, model: ModelChoice): Promise<void> {
		const open = await this.h.harness(context);
		await open.ready(context);
		await withTicks(open.objects!.agent, "configure")!.setModel({ conversation, model }, context);
		await until(
			await this.h.host.registry(SessionSettings, context),
			(now) => now?.known === true && levelOf(now, conversation) === model.thinking,
			within("the pick", context),
		);
		await open.ready(context);
	}

	/** Turns Auto on in `conversation` as its thinking menu does. */
	async turnAutoOn(conversation: ConversationKey): Promise<void> {
		const { h, owner } = this.#made;
		const client = createHost<PiRoamPrincipal>({ principal: owner, onError: () => {} });
		const [up, down] = memoryLinkPair();
		try {
			client.connect(up, { principal: { kind: "worker", session: h.session } }, context);
			h.host.accept(down, { principal: owner }, context);
			await client.load([], context);
			await client.root(async (ctx) => {
				const menu = await ctx.get(AutoMenu, { session: h.session, conversation });
				await withTicks(menu, "configure")!.setAuto({ auto: true }, ctx);
			}, context);
		} finally {
			await client.close(context);
		}
	}

	/** Registers a subagent `name` at `model`, as another plugin does without Pi's spawn. */
	async register(name: string, model: ModelChoice): Promise<ConversationKey> {
		const open = await this.h.harness(context);
		const { id } = await open.durable.createConversation({ ownership: { kind: "ownerless" } }, context);
		const conversation = conversationKey(id);
		await withTicks(open.objects!.agent, "spawn")!.addAgent({ name, conversation, model }, context);
		await until(
			await this.h.host.registry(SessionSettings, context),
			(now) => now?.known === true && now.conversations.get(conversation)?.name === name,
			within("the subagent", context),
		);
		await open.ready(context);
		return conversation;
	}

	/** A person archives a worker and takes the agents' right to bring it back, which Pi's own send then needs. */
	async archive(conversation: ConversationKey): Promise<void> {
		const { h, t, owner } = this.#made;
		const open = await h.harness(context);
		await withTicks(open.objects!.agent, "archive")!.archiveAgent({ conversation, archived: true }, context);
		await until(
			await h.host.registry(SessionSettings, context),
			(now) => now?.known === true && now.conversations.get(conversation)?.archived === true,
			within("the archived one", context),
		);
		const party = { kind: "agent", session: h.session } as const;
		const by = { kind: "person", person: owner.person } as const;
		const store = await thingsStore(t.host, context);
		await store.setRole({ workspace: h.workspace, party, role: "viewer", source: { kind: "manual" }, by }, context);
		await until(
			open.objects!.agent.state,
			() => withTicks(open.objects!.agent, "archive") === undefined,
			within("the role", context),
		);
	}

	/** Presses Stop on the main agent, and has it answer once more: `direct` counts the results it was sent. */
	async stop(): Promise<void> {
		await (await this.thread(MAIN)).abort(context);
		assert.equal((await this.h.ask("Never mind.", context)).status, "done");
	}

	/** Leaves Director mode in its store alone, as `exit` does once no agent works. */
	async leave(): Promise<void> {
		await (await this.h.harness(context)).durable.commit(async (tx) => {
			(await tx.doc(DirectorDoc)).main = null;
		}, context);
	}

	/** `conversation`'s own level, a person's or its role's: the one in the session's settings. */
	async level(conversation: ConversationKey): Promise<ThinkingLevel | undefined> {
		const now = (await this.h.host.registry(SessionSettings, context)).value;
		return now?.known === true ? levelOf(now, conversation) : undefined;
	}

	/** The level `conversation`'s agent is at: its own, or the one Auto effort lends it. */
	async lent(conversation: ConversationKey): Promise<ThinkingLevel | undefined> {
		const { durable } = await this.h.harness(context);
		return (await durable.snapshot(AgentDoc, conversationId(conversation), context))?.thinkingLevel;
	}

	/** How Auto effort itself says `conversation` stands, as its picker reads it. */
	async status(conversation: ConversationKey) {
		return this.h.host.usableRegistry(AutoWork)!.value!.status(conversation, context);
	}

	async thread(conversation: ConversationKey) {
		const { durable } = await this.h.harness(context);
		return (await durable.conversation(conversationId(conversation), context))!;
	}

	async idle(conversation: ConversationKey): Promise<void> {
		await (await this.thread(conversation)).waitForIdle(context);
	}

	/** Waits until no agent works and no message is on its way. */
	async quiet(): Promise<void> {
		await until((await this.h.harness(context)).active, (active) => !active, within("all at rest", context));
	}

	/** The levels the workers' requests asked for, and the texts the judge got. */
	levels(): readonly (string | undefined)[] {
		return this.wire.chats.filter(({ model }) => model !== MAIN_MODEL).map(({ level }) => level);
	}

	judged(): readonly string[] {
		return this.wire.judged.map(({ text }) => text);
	}
}

/** Whether `chat` is an account reader's, by the note Director adds to its task. */
export const isReader = ({ messages }: Chat) =>
	messages.some(
		({ role, content }) => role === "user" && JSON.stringify(content).includes("You are a read-only account reader"),
	);
export const readerCall = (name: string, task: string) =>
	`tools.lamer217__director__start_reader(${JSON.stringify({ name, task })})`;
export const startCall = (name: string, task: string, role = "good") =>
	`tools.lamer217__director__start(${JSON.stringify({ name, role, task })})`;
export const sendCall = (name: string, message: string) =>
	`tools.lamer217__director__send(${JSON.stringify({ name, message })})`;

function levelOf(now: Extract<SessionSettings, { known: true }>, conversation: ConversationKey) {
	return (now.conversations.get(conversation)?.model ?? (conversation === now.main ? now.model : null))?.thinking;
}
