// A session's Director mode as its own store keeps it, and what its workers are doing.

import type { Context } from "@earendil-works/pi-roam/v1";
import {
	type ConversationKey,
	conversationId,
	conversationKey,
	inputAuthor,
	inputMentions,
	type ModelChoice,
} from "@earendil-works/pi-roam/v1/harness";
import { type ConversationId, defineDoc, LiveDoc } from "@earendil-works/pi-roam/v1/worker";
import type { KnownSettings, OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { DirectorOffMention } from "./contract.ts";
import { directorPlugin } from "./plugin.ts";

/** How many workers may be working at once in a session. Idle, paused and finished ones don't count. */
export const MAX_ACTIVE = 12;

/**
 * A worker the director started: its subagent's name, its role, and the role's model as it was then. `auto`: its role
 * was on Auto. It joined version 2 of the document as an optional member, which version 0.3.0 passes over: a document of
 * a higher version it would refuse, and the mode with it.
 */
export type Worker = { name: string; role: string; model: ModelChoice; auto?: true };

export const DirectorDoc = defineDoc<{
	/** The conversation the mode was turned on in; `null` while it is off. */
	main: ConversationKey | null;
	/** Whether the session's mode was chosen, by its first message or by a person: the settings never choose again. */
	decided: boolean;
	/** Workers the last exit asked to stop that aren't known to have stopped. */
	stopping: number;
	/** Kept while the mode is off, so a later run can take them up again. */
	workers: Worker[];
}>({
	kind: directorPlugin.id("mode"),
	version: 2,
	scope: "session",
	initial: () => ({ main: null, decided: false, stopping: 0, workers: [] }),
	// Version 1 is from before new chats could start in the mode: those sessions stay as they are.
	migrate: (old) => ({
		...(old as { main: ConversationKey | null; stopping: number; workers: Worker[] }),
		decided: true,
	}),
	checkpointWhen: () => true,
});

/** Whether `entry`, a conversation's only one, starts a new chat: a person's message that doesn't opt out. */
export function startsChat(entry: { readonly kind: string; readonly data?: unknown }): boolean {
	return (
		inputAuthor(entry)?.kind === "person" &&
		!inputMentions(entry).some(({ type }) => type === DirectorOffMention.name)
	);
}

/** The conversation of the subagent named `name` that is not archived. */
export function conversationOf(settings: KnownSettings | undefined, name: string): ConversationKey | undefined {
	for (const [key, own] of settings?.conversations ?? []) if (own.name === name && own.archived !== true) return key;
	return undefined;
}

/** The subagents plugin's task that carries one message to a subagent. */
export const CARRIER = "pi.subagents.reporter";

/** The carriers not finished yet, each with the conversation it goes to and whether its message arrived there. */
export async function carriers(open: OpenHarness, ctx: Context) {
	const { tasks } = await open.durable.inspect(ctx);
	return tasks.flatMap(({ record }) => {
		if (record.kind !== CARRIER) return [];
		const { to } = record.input as { to: ConversationId };
		const { state } = record as { state: { checkpoint?: { phase?: string } } };
		const phase = state.checkpoint?.phase;
		return [{ id: record.id, to: conversationKey(to), arrived: phase !== "setup" && phase !== "deliver" }];
	});
}

/**
 * The subagents working now, whoever started them, with those a message is on its way to: it starts them. The carriers
 * are read first, as a carrier's message arrives in the commit that starts the run.
 */
export async function working(
	open: OpenHarness,
	settings: KnownSettings | undefined,
	ctx: Context,
): Promise<Set<ConversationKey>> {
	const found = new Set((await carriers(open, ctx)).filter(({ arrived }) => !arrived).map(({ to }) => to));
	for (const [key, own] of settings?.conversations ?? [])
		if (own.name !== undefined && (await open.durable.snapshot(LiveDoc, conversationId(key), ctx))?.run !== undefined)
			found.add(key);
	return found;
}
