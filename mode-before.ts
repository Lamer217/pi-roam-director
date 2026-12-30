// A session's mode as the plugin stored it before it was renamed (before-rename.ts), and how it comes to today's
// document (state.ts): copied once, where today's isn't there yet, before anything else is written to that one. The old
// one stays as it is.

import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/pi-roam/v1";
import { defineDoc, type HookApi } from "@earendil-works/pi-roam/v1/worker";
import type { HarnessEffects } from "@earendil-works/pi-roam/v1/worker/harness";
import { before } from "./before-rename.ts";
import { DirectorDoc, initial, type ModeState } from "./state.ts";

/** Its version 2 has the shape of today's version 1. */
export const ModeBefore = defineDoc<ModeState>({
	kind: before.id("mode"),
	version: 2,
	scope: "session",
	initial,
	// Version 1 (0.2) is from before new chats could start in the mode: those sessions stay as they are.
	migrate: (old) => ({ ...(old as Omit<ModeState, "decided">), decided: true }),
	checkpointWhen: () => true,
});

/**
 * The session's mode; `undefined` where nothing is stored. What it had before the rename counts until it is carried
 * over: the main agent may be in the middle of its work then, and must find its limits at every step.
 */
export async function modeOf(
	read: Pick<HookApi, "snapshot">,
	context: Context,
): Promise<Readonly<ModeState> | undefined> {
	return (await read.snapshot(DirectorDoc, context)) ?? (await read.snapshot(ModeBefore, context));
}

/** What this needs of a session's Durable. */
export type Stores = Pick<HarnessEffects, "commit" | "snapshot">;

/** Carries over the mode the session has under the old name alone. */
export async function carryOverMode(stores: Stores, context: Context): Promise<void> {
	// Read before the commit: within one, asking for a document that isn't there makes it.
	if ((await stores.snapshot(DirectorDoc, context)) !== undefined) return;
	const then = await stores.snapshot(ModeBefore, context);
	if (then === undefined) return;
	await stores.commit(async (tx) => {
		Object.assign(await tx.doc(DirectorDoc), structuredClone(then));
	}, context);
}

/**
 * `carryOverMode` once for everyone in this worker who is about to change the mode: of two copies at once, the second
 * would undo what was changed after the first.
 */
export function carryingOver(): (stores: Stores) => Promise<void> {
	let once: Promise<void> | undefined;
	return (stores) => {
		once ??= carryOverMode(stores, BACKGROUND_CONTEXT).catch((error: unknown) => {
			once = undefined;
			throw error;
		});
		return once;
	};
}
