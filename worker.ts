// Director mode on a session's worker: the guard that keeps the main agent from changing anything, the mode's switch for
// people, and what a new session's first message starts with: the settings' default, unless a mention in it says else.

import {
	awaitWithContext,
	BACKGROUND_CONTEXT,
	type Context,
	constant,
	contribute,
	defineFacet,
	deny,
	forbidden,
	type Reference,
	reportError,
	until,
	Workspace,
	type WorkspaceId,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import {
	type ConversationKey,
	conversationId,
	conversationKey,
	inputAuthor,
	type ModelChoice,
} from "@earendil-works/pi-roam/v1/harness";
import { SessionModels } from "@earendil-works/pi-roam/v1/providers";
import {
	AssistantEntry,
	admitBySessionAccess,
	type ConversationView,
	type Cursor,
	defineExtension,
	GenerationTask,
	hook,
	LiveDoc,
	section,
	type TaskId,
	ToolTask,
	type Tx,
	WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import {
	HarnessPlugins,
	HeldThings,
	type Holding,
	type KnownSettings,
	type OpenHarness,
	SessionHarness,
	SessionSettings,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { mentionExpander } from "@earendil-works/pi-roam/v1/worker/mentions";
import { stopConversation } from "@earendil-works/pi-roam/v1/worker/sessions";
import { AutoWork } from "./auto-effort/contract.worker.ts";
import { MentionBefore, OffMentionBefore } from "./before-rename.ts";
import { Director, DirectorMention, DirectorOffMention, MENTION_LABEL, OFF_LABEL, RolesKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { carryingOver, modeOf } from "./mode-before.ts";
import { directorPlugin } from "./plugin.ts";
import { personGave, READERS } from "./reading.ts";
import { carriers, conversationOf, DirectorDoc, startsChat, working } from "./state.ts";
import { Turns } from "./turns.ts";
import {
	ANSWER,
	ASK_ELEVATION,
	DROP_ELEVATION,
	instructions,
	LIST,
	NAMESPACE,
	PAUSE,
	REQUESTS,
	SEND,
	type Session,
	START,
	START_READER,
	workerTools,
} from "./workers.ts";

/** What the director may call. Code mode only runs these too: each call a script makes is checked like a direct one. */
const ALLOWED = new Set([
	"read",
	"codemode",
	START,
	START_READER,
	SEND,
	PAUSE,
	LIST,
	ANSWER,
	// Asking gives nothing by itself: a person approves, and the role an approval gives lifts none of these limits.
	ASK_ELEVATION,
	REQUESTS,
	DROP_ELEVATION,
	"pi__subagents__tools__list",
	"pi__context__tools__search",
	"pi__context__tools__read",
	"pi__docs__tools__list",
	"pi__docs__tools__read",
]);

/**
 * How long a new chat's first message waits, in all, for the settings and models that decide its mode. Past it the chat
 * starts without Director mode, for good.
 */
const DECISION_MS = 5_000;

const admitSession = admitBySessionAccess(Director);

export default defineFacet((host, self) => {
	const carriedOver = carryingOver();
	// Pi holds a kind's things for the session's agents only where the kind gives them something, be it nothing.
	// The mode from before the plugin was renamed is carried over before the session's work goes on, with none held too.
	thingHarness(self, RolesKind, () => ({ effect: carriedOver }));
	let runtime: WorkerRuntime | undefined;
	let harness: () => OpenHarness | undefined = () => undefined;
	let settings: () => KnownSettings | undefined = () => undefined;
	let holding: () => Holding | undefined | null = () => undefined;
	/** The same two once there are any. */
	let settingsSoon: (ctx: Context) => Promise<SessionSettings | undefined | null> = async () => undefined;
	let holdingSoon: (ctx: Context) => Promise<Holding | undefined | null> = async () => undefined;
	let settingsWatch: Session["settingsWatch"] = () => {
		throw new Error("Director: the session's settings are not followed yet.");
	};
	contribute(host, directorPlugin.id("session"), (scope) => {
		runtime = scope.registry(WorkerRuntime).value;
		const harnesses = scope.registry(SessionHarness);
		const chosen = scope.registry(SessionSettings);
		const held = scope.registry(HeldThings);
		harness = () => harnesses.value;
		settings = () => (chosen.value?.known === true && !chosen.value.ended ? chosen.value : undefined);
		settingsWatch = () => chosen;
		holding = () => held.value;
		settingsSoon = (ctx) => until(chosen, (value) => value != null, ctx);
		holdingSoon = (ctx) => until(held, (value) => value != null, ctx);
	});

	/** The Director settings in effect in `held`: the holding keeps things of a kind under its name, nearest last. */
	const nearest = (held: Holding | undefined | null) => {
		const ref = held?.things.get(RolesKind.name)?.at(-1)?.ref as Reference<typeof RolesKind.contract> | undefined;
		return ref === undefined ? undefined : withTicks(ref, "read");
	};
	/** Whether the session's agents can use one of `models` now. */
	const offered = async (models: readonly ModelChoice[], ctx: Context): Promise<boolean> => {
		if (runtime === undefined || models.length === 0) return false;
		const { host, session: workspace } = runtime;
		return host.root(async (scope) => {
			const own = withTicks(await scope.get(SessionModels, { workspace, agents: "own" }), "worker");
			if (own === undefined) return false;
			await until(own.complete, Boolean, scope);
			const rows = await own.list({}, scope);
			return models.some(({ provider, model }) =>
				rows.some((row) => row.provider === provider && row.models.some((each) => each.model === model)),
			);
		}, ctx);
	};

	/** Whether `conversation` is the director: where the mode was turned on, and the main one if a person moved it. */
	const directs = (main: ConversationKey | null | undefined, conversation: ConversationKey) =>
		main != null && (conversation === main || conversation === settings()?.main);

	const trusted = new Set<TaskId>();
	const turns = new Turns();
	const session: Session = {
		open() {
			const open = harness();
			if (open === undefined) throw forbidden("Director: the session is not ready.");
			return open;
		},
		carriedOver: () => carriedOver(session.open().durable),
		settings: () => settings(),
		settingsWatch: () => settingsWatch(),
		roles: () => nearest(holding())?.roles.value ?? [],
		available: (model, ctx) => offered([model], ctx),
		// Not a registry of the object above, which without Auto effort would then never start.
		auto: () => runtime?.host.usableRegistry(AutoWork)?.value,
		turns,
		async trusted(api, work) {
			trusted.add(api.taskId);
			try {
				return await work();
			} finally {
				trusted.delete(api.taskId);
			}
		},
		async stopAndArchive(conversation, ctx) {
			const open = harness();
			if (open === undefined) return;
			for (const { id, to } of await carriers(open, ctx))
				if (to === conversation) await open.durable.abortTask(id, ctx);
			await stopConversation(open, conversation, ctx);
			if (runtime === undefined) return;
			const objects = open.objects;
			await runtime.host.root(
				async (rootCtx) => {
					const archive = withTicks(objects?.agent, "archive");
					if (archive !== undefined) await archive.archiveAgent({ conversation, archived: true }, rootCtx);
				},
				withAbortSignal(AbortSignal.timeout(30_000), ctx),
			);
		},
	};

	/**
	 * Whether the message `conversation` is about to answer starts a new chat in the mode; `undefined` where that isn't
	 * asked: outside the main conversation, or once the session's work ended.
	 */
	const startsOn = async (conversation: ConversationKey, ctx: Context): Promise<boolean | undefined> => {
		const known = await settingsSoon(ctx);
		if (known?.known !== true || known.ended || conversation !== known.main) return undefined;
		const main = await session.open().durable.conversation(conversationId(conversation), ctx);
		// Anything before the message, of whatever kind, and the chat isn't new.
		const [first, second] = (await main!.entries({ order: "ascending" }, 2, undefined, ctx)).items;
		if (first === undefined || second !== undefined || !startsChat(first)) return false;
		const here = nearest(await holdingSoon(ctx));
		if (here === undefined || !(await until(here.onByDefault, () => true, ctx))) return false;
		const roles = await until(here.roles, () => true, ctx);
		return offered(
			roles.flatMap(({ model }) => (model === null ? [] : [model])),
			ctx,
		);
	};

	/** Decides the mode of a session once, before the first request of its first message, and says whether it is on. */
	const decide = async (conversation: ConversationKey, ctx: Context): Promise<boolean> => {
		const bound = withAbortSignal(AbortSignal.timeout(DECISION_MS), ctx);
		let on: boolean | undefined = false;
		try {
			on = await awaitWithContext(startsOn(conversation, bound), bound);
		} catch (error) {
			if (ctx.abortSignal?.aborted) throw error;
			reportError("lamer217.director: a new chat starts without Director mode", error, BACKGROUND_CONTEXT);
		}
		if (on === undefined) return false;
		await session.carriedOver();
		return session.open().durable.commit(async (tx) => {
			const state = await tx.doc(DirectorDoc);
			// A person may have chosen meanwhile.
			if (!state.decided) {
				state.decided = true;
				if (on) state.main = conversation;
			}
			return directs(state.main, conversation);
		}, ctx);
	};

	self.contribute(HarnessPlugins, [
		defineExtension({
			name: directorPlugin.id("mode"),
			namespaces: [{ name: NAMESPACE, description: "Director mode's workers. Only while Director mode is on." }],
			tools: workerTools(session),
			sections: [
				// Pi renders the sections before it fixes a request's prompt, and before any tool runs: a mode decided here
				// holds from the first request on.
				section("director", async ({ conversationId: id, agent, read }, ctx) => {
					const state = await modeOf(read, ctx);
					const key = conversationKey(id);
					const on = state?.decided === true ? directs(state.main, key) : await decide(key, ctx);
					return on ? instructions(session.roles(), new Set(agent.callable.map(({ name }) => name))) : undefined;
				}),
			],
			hooks: [
				hook(ToolTask, {
					async beforeTool({ name, arguments: args, parent }, api, ctx) {
						const state = await modeOf(api, ctx);
						if (!directs(state?.main, conversationKey(api.conversationId)) || ALLOWED.has(name)) return undefined;
						if (parent !== undefined && trusted.has(parent.taskId)) return undefined;
						const reader = READERS.has(name);
						if (reader && (await personGave(name, args, api, ctx))) return undefined;
						const instead = reader
							? "Director may read only URLs the person gave in their messages; give this to a worker."
							: name.startsWith("pi__subagents__tools__")
								? `Use ${START}, ${SEND} and ${PAUSE}, also where a prompt says otherwise.`
								: "Give the work to a worker.";
						return { block: `Director mode: ${name} is not allowed here. ${instead}` };
					},
				}),
				hook(GenerationTask, {
					// A new subagent starts as a copy of the main agent until Pi applies its own model. Pi waits for that, but
					// only so long: past it, the first request would run on the main model.
					async beforeRequest(_request, api, ctx) {
						const key = conversationKey(api.conversationId);
						const name = settings()?.conversations.get(key)?.name;
						const worker = (await modeOf(api, ctx))?.workers.find((each) => each.name === name);
						const model = (await api.agent(ctx)).model;
						const open = harness();
						if (worker === undefined || open === undefined) return undefined;
						if (model?.provider === worker.model.provider && model.modelId === worker.model.model)
							return undefined;
						const answers = await api.entries({ order: "ascending" }, 50, undefined, ctx);
						if (answers.items.some((entry) => AssistantEntry.is(entry))) return undefined;
						// A hook can't refuse a request: stop the run and hold the request until that ended it.
						stopConversation(open, key, BACKGROUND_CONTEXT).catch((error: unknown) =>
							reportError(
								"lamer217.director: stopping a worker without its role's model",
								error,
								BACKGROUND_CONTEXT,
							),
						);
						const { promise, reject } = Promise.withResolvers<undefined>();
						ctx.abortSignal?.addEventListener("abort", () => reject(ctx.abortSignal?.reason), { once: true });
						return promise;
					},
				}),
			],
		}),
	]);

	/** Turns the mode on in `main`, unless its agent works. */
	const enter = async (tx: Tx, main: ConversationKey) => {
		const state = await tx.doc(DirectorDoc);
		if (state.main !== null)
			throw forbidden("lamer217.director: already on", { message: messages.message("alreadyOn") });
		if ((await tx.doc(LiveDoc, conversationId(main))).run !== undefined)
			throw forbidden("lamer217.director: the main agent works", { message: messages.message("busyOn") });
		state.main = main;
		state.decided = true;
		state.stopping = 0;
	};

	/** Whether `conversation` is the main one and nobody and nothing sent it a message yet. */
	const unspoken = async (tx: Tx, conversation: ConversationKey): Promise<boolean> => {
		if (conversation !== settings()?.main) return false;
		const query = { conversationId: conversationId(conversation), order: "ascending" } as const;
		let cursor: Cursor | undefined;
		do {
			const page = await tx.scanEntries(query, 50, cursor);
			if (page.items.some((entry) => inputAuthor(entry) !== undefined)) return false;
			cursor = page.next;
		} while (cursor !== undefined);
		return true;
	};
	const UNCHANGED = "Director mode was not changed: a person turns it on or off with the button beside Send.";

	// A draft written before the plugin was renamed still has the mention of then.
	for (const type of [DirectorMention, MentionBefore])
		mentionExpander(self, type, {
			ids: () => [],
			available: () => ({ kind: "readable" }),
			async expand(_subject, { conversation, objects }) {
				await session.carriedOver();
				const on = await session.open().durable.commit(async (tx) => {
					const state = await tx.doc(DirectorDoc);
					if (state.main !== null) return true;
					// Only a new session's first message: in one under way the button decides, for those who may configure it.
					if (!(await unspoken(tx, conversation))) return false;
					await enter(tx, conversation);
					return true;
				}, BACKGROUND_CONTEXT);
				if (on) nameWithoutMention(objects.here.info.value.workspace, MENTION_LABEL);
				const note = on ? "This session works in Director mode." : UNCHANGED;
				return { kind: "expanded", attributes: [["note", note]], content: [] };
			},
		});

	for (const type of [DirectorOffMention, OffMentionBefore])
		mentionExpander(self, type, {
			ids: () => [],
			available: () => ({ kind: "readable" }),
			async expand(_subject, { conversation, objects }) {
				await session.carriedOver();
				const first = await session.open().durable.commit(async (tx) => {
					if (!(await unspoken(tx, conversation))) return false;
					// Leaves a mode on that a person, or the other mention, turned on.
					(await tx.doc(DirectorDoc)).decided = true;
					return true;
				}, BACKGROUND_CONTEXT);
				if (first) nameWithoutMention(objects.here.info.value.workspace, OFF_LABEL);
				const note = first ? "The person started this session without Director mode." : UNCHANGED;
				return { kind: "expanded", attributes: [["note", note]], content: [] };
			},
		});

	/** Pi names a new session after its first message: takes the mention labelled `label` out of that name. */
	const nameWithoutMention = (workspace: WorkspaceId, label: string) => {
		runtime?.host
			.root(
				async (ctx) => {
					const here = await ctx.get(Workspace, { workspace });
					const { name } = await until(here.info, (info) => info.name.includes(`@${label}`), ctx);
					const rest = name.replace(`@${label}`, "").replace(/\s+/g, " ").trim();
					if (rest !== "") await withTicks(here, "rename")?.setName({ name: rest }, ctx);
				},
				withAbortSignal(AbortSignal.timeout(30_000), BACKGROUND_CONTEXT),
			)
			// Only the name's looks are at stake: it keeps the mention.
			.catch(() => {});
	};

	host.serve(
		Director,
		(_params, _principal, _admitted, instance) => {
			const harnesses = instance.registry(SessionHarness);
			const chosen = instance.registry(SessionSettings);
			const stored = instance.follow(harnesses, async (open, observer, ctx) => {
				await carriedOver(open.durable);
				await open.durable.commit(async (tx) => {
					await tx.doc(DirectorDoc);
				}, ctx);
				return (await open.durable.observeDoc(DirectorDoc, observer, ctx))!;
			});
			// The newest entry of the main conversation is enough to tell a new chat.
			const view = instance.follow(harnesses, async (open, observer, ctx) => {
				const known = await until(chosen, (value) => value != null, ctx);
				if (known?.known !== true) return { value: null, detach: () => {} };
				return open.durable.observeConversation(conversationId(known.main), observer, ctx, { min: 1, max: 1 });
			});
			const starting = instance.derive([view], ([now]) => now !== null && startsHere(now));
			const mode = instance.derive([stored, starting], ([{ main, decided, stopping }, starting]) => ({
				on: main !== null,
				stopping,
				undecided: !decided && starting,
			}));
			const ready = async (ctx: Context) => {
				const open = (await until(harnesses, (open) => open !== undefined, ctx))!;
				await carriedOver(open.durable);
				return open;
			};
			return {
				mode: () => mode,
				enter: async (ctx) => {
					const open = await ready(ctx);
					const known = await until(chosen, (value) => value != null, ctx);
					if (known?.known !== true) throw forbidden("lamer217.director: the session ended");
					await open.durable.commit((tx) => enter(tx, known.main), ctx);
					return null;
				},
				exit: async (ctx) => {
					const open = await ready(ctx);
					return turns.inTurn(async () => {
						const active = await working(open, settings(), ctx);
						const stop = await open.durable.commit(async (tx) => {
							const state = await tx.doc(DirectorDoc);
							// Also before the first message: it then starts without the mode.
							state.decided = true;
							if (state.main === null) return [];
							// In the commit that gives the tools back, so they never come back in the middle of a turn.
							for (const main of new Set([state.main, settings()?.main ?? state.main]))
								if ((await tx.doc(LiveDoc, conversationId(main))).run !== undefined)
									throw forbidden("lamer217.director: the main agent works", {
										message: messages.message("busyOff"),
									});
							const running = state.workers.flatMap(({ name }) => {
								const conversation = conversationOf(settings(), name);
								return conversation !== undefined && active.has(conversation) ? [conversation] : [];
							});
							state.main = null;
							state.stopping = running.length;
							return running;
						}, ctx);
						// Not waited for: a worker may take long to stop. What it says while it does stays in its own view.
						if (stop.length > 0)
							stopAll(open, stop).catch((error: unknown) =>
								reportError("lamer217.director: stopping workers", error, BACKGROUND_CONTEXT),
							);
						return null;
					});
				},
				dismiss: async (ctx) => {
					await (await ready(ctx)).durable.commit(async (tx) => {
						(await tx.doc(DirectorDoc)).stopping = 0;
					}, ctx);
					return null;
				},
			};
		},
		{
			// Never an agent: the director must not turn its own restriction off.
			admit: (params, principal, admission) =>
				principal.kind === "person"
					? admitSession(params, principal, admission)
					: constant(deny("Only people can turn Director mode on or off.")),
		},
	);
});

/**
 * Whether the conversation in `view` is still to start a chat: nothing in it yet, or only the first message, whose run is
 * about to decide the mode.
 */
function startsHere({ entries, before, docs }: ConversationView): boolean {
	const [first] = entries;
	if (before !== undefined) return false;
	return first === undefined || (startsChat(first) && docs[LiveDoc.definition.kind]?.run !== undefined);
}

/** Stops `workers` without reports, which would start the main agent, and notes how many are still working then. */
async function stopAll(open: OpenHarness, workers: readonly ConversationKey[]): Promise<void> {
	const ctx = BACKGROUND_CONTEXT;
	const stopped = await Promise.allSettled(
		workers.map(async (worker) => {
			for (const { id, to } of await carriers(open, ctx)) if (to === worker) await open.durable.abortTask(id, ctx);
			await stopConversation(open, worker, ctx);
		}),
	);
	const left = stopped.filter(({ status }) => status === "rejected").length;
	await open.durable.commit(async (tx) => {
		const state = await tx.doc(DirectorDoc);
		// Turned on again meanwhile: nothing to say any more.
		if (state.main === null && state.stopping > 0) state.stopping = left;
	}, ctx);
}
