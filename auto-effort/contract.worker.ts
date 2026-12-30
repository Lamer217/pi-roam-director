// What another plugin's worker code may ask of Auto in its session. Read it at each use, outside any object:
// `runtime.host.usableRegistry(AutoWork)?.value` is `undefined` while Auto effort isn't installed, is off or is still
// loading. `self.registry(AutoWork)` would keep the reader's own object from starting without Auto effort.

import { type Context, plugin } from "@earendil-works/pi-roam/v1";
import type { ConversationKey, ModelChoice, ThinkingLevel } from "@earendil-works/pi-roam/v1/harness";
import type { Models } from "@earendil-works/pi-roam/v1/worker";
import type { EffortReason, EffortStatus } from "./effort.ts";

/** A task or message an agent is about to be given: its words, which the judge gets, and the calling tool's `api.models`. */
export type Dispatch = { readonly text: string; readonly models: Models };

/** The level a dispatch runs at and why; `fixed`: its conversation's own level, which it is started with. */
export type Judged = { readonly level: ThinkingLevel; readonly reason: EffortReason; readonly fixed: ThinkingLevel };

/** A subagent about to be started. Auto knows it by all of these together. */
export type Start = {
	readonly name: string;
	/** The very one given to `judge` and to the native spawn: its setting. */
	readonly model: ModelChoice;
	/** The conversation whose tool call starts it: `conversationKey(api.conversationId)`. */
	readonly caller: ConversationKey;
	/** Its whole first message, as the native spawn gets it, with whatever is added to the words that were judged. */
	readonly input: string;
};

/** What was judged for a conversation's next message, for `send`. Nothing in it is for the caller to change. */
export type Verdict = {
	readonly level: ThinkingLevel | null;
	readonly reason: EffortReason;
	readonly revision: number;
};

/** What the native call answered, and how Auto stands in the conversation after it. */
export type Sent<T> = { readonly result: T; readonly status: EffortStatus };

/**
 * `judge` and `prepare` only ask: whatever becomes of the dispatch, they leave nothing behind. `start` and `send` make the
 * accepted dispatch: `native` is the native call, which must reject where nothing was started or sent. They reject with
 * its error alone, or before it where `context` is cancelled. A failure of Auto's own is reported and never stops one.
 */
export type AutoWork = {
	/** Judges the task of a subagent about to be started with `model`. Without a judge the level is the fallback. */
	judge(dispatch: Dispatch, model: ModelChoice, context: Context): Promise<Judged>;
	/**
	 * Runs `native`, which spawns the subagent of `start`, and puts that one on Auto at the judged level before its first
	 * request. Its own setting stays `model`. While `native` runs, a subagent is taken only by its caller, name, model and
	 * first message together; after it, only the conversation it answered. Does nothing where its level isn't
	 * `judged.fixed` (someone picked another) or Auto was turned on or off in it already: `status` says so.
	 */
	start<T extends { readonly conversation: ConversationKey }>(
		judged: Judged,
		start: Start,
		native: () => Promise<T>,
		context: Context,
	): Promise<Sent<T>>;
	/**
	 * Judges the next message to a conversation. `null`, and no judge is asked, where the conversation isn't on Auto or
	 * works.
	 */
	prepare(conversation: ConversationKey, dispatch: Dispatch, context: Context): Promise<Verdict | null>;
	/**
	 * Sets the level judged, then runs `native`, which sends the message; where that rejects, the level and the status are
	 * again what they were. Call it after your last check. Leaves the level where the verdict is `null`, a run started
	 * since `prepare`, or someone picked a level or model.
	 */
	send<T>(
		conversation: ConversationKey,
		verdict: Verdict | null,
		native: () => Promise<T>,
		context: Context,
	): Promise<Sent<T>>;
	status(conversation: ConversationKey, context: Context): Promise<EffortStatus>;
};

/** Version 2 knew a subagent by its name and model alone, and set a message's level before it was sent. */
export const AutoWork = plugin("lamer217.auto-effort").registry<AutoWork, AutoWork | undefined>("work", { version: 3 });
