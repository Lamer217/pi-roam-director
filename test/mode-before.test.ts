// What a session of `roam.director`, the plugin's name up to 0.8, has once the plugin is updated: its mode, whether it was
// decided, and its workers, stored by the old versions' own definitions. The old document must stay as it was, so that
// the old version put back finds it. The same on a running Pi, with workers under way, is in apply/.

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import {
	builtInPlugin,
	ids,
	ROOT_CONVERSATION as MAIN,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { defineDoc, fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { carryingOver, type Stores } from "../mode-before.ts";
import { DirectorDoc, type ModeState, type Worker } from "../state.ts";
import { DirectorDoc as DocV2 } from "./director-0.8.0/state.ts";
import { type Install, PLUGIN, updatable, V080 } from "./plugin.ts";

/** The document of 0.2.0. */
const DocV1 = defineDoc<{ main: ConversationKey | null; stopping: number; workers: Worker[] }>({
	kind: DocV2.definition.kind,
	version: 1,
	scope: "session",
	initial: () => ({ main: null, stopping: 0, workers: [] }),
	checkpointWhen: () => true,
});

const model = { provider: ids.thing("provider", ModelProvider), model: ids.model("m"), thinking: "high" } as const;
const WORKERS: Worker[] = [
	{ name: "parser", role: "good", model, auto: true },
	{ name: "docs", role: "fast", model: { ...model, thinking: "off" } },
];
const ON: ModeState = { main: MAIN, decided: true, stopping: 0, workers: WORKERS };
const OFF: ModeState = { main: null, decided: true, stopping: 2, workers: WORKERS };

let plugin: Install;
let t: TestServer;
let h: TestHarness;
beforeEach(async () => {
	plugin = updatable(V080);
	t = await testServer({ plugins: [plugin.folder, TEST_MODEL_PROVIDER] }, context);
	const plugins = [plugin.folder, ...["subagents", "tools", "mentions"].map(builtInPlugin)];
	h = await testHarness(t, { plugins, settings: "agent thing" }, context);
	await h.harness(context);
});
afterEach(async () => {
	// Where the harness's own worker takes long to follow the server, it says that it waits for the old settings.
	const errors = [...h.errors, ...t.errors].filter((error) => !JSON.stringify(error).includes('"unbound_long"'));
	await h.close(context);
	await t.close(context);
	assert.deepEqual(errors, []);
});

const durable = async () => (await h.harness(context)).durable;
const ready = async () => (await h.harness(context)).ready(context);
/** `version` in the old one's place, on the worker that runs or on the next one. */
const change = async (version: string, how: "reload" | "restart") => {
	plugin.put(version);
	await t.apply(context);
	await h[how](context);
	await ready();
};
const leave = async (state: ModeState) =>
	(await durable()).commit(async (tx) => {
		Object.assign(await tx.doc(DocV2), structuredClone(state));
	}, context);
const today = async () => (await durable()).snapshot(DirectorDoc, context);
const before = async () => (await durable()).snapshot(DocV2, context);

/** Whether the main agent is directing: its prompt says so and its shell is refused; both or none. */
const directs = async (): Promise<boolean> => {
	h.respond([
		fauxAssistantMessage([fauxToolCall("bash", { command: "true" })], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxText("ok")]),
	]);
	assert.equal((await h.ask("Run it", context)).status, "done");
	const refused = /Director mode: bash is not allowed here/.test(h.results().at(-1)!.text);
	assert.equal(h.sections().has("director"), refused);
	return refused;
};

describe("a session's mode from before the rename", () => {
	for (const how of ["reload", "restart"] as const) {
		it(`is on after a ${how}, with its workers, and stays off once it is turned off today`, async () => {
			await leave(ON);
			await change(PLUGIN, how);
			assert.deepEqual(await today(), ON);
			assert.equal(await directs(), true);
			await (await durable()).commit(async (tx) => {
				(await tx.doc(DirectorDoc)).main = null;
			}, context);
			await h.restart(context);
			await ready();
			await h.reload(context);
			await ready();
			assert.deepEqual(await today(), { ...ON, main: null });
			assert.equal(await directs(), false);
			assert.deepEqual(await before(), ON);
		});

		it(`is off after a ${how} where it was, for good`, async () => {
			await leave(OFF);
			await change(PLUGIN, how);
			assert.deepEqual(await today(), OFF);
			assert.equal(await directs(), false);
			assert.deepEqual(await before(), OFF);
		});
	}

	it("of 0.2.0 is decided, on or off", async () => {
		for (const main of [MAIN, null]) {
			const state = { main, stopping: 1, workers: WORKERS };
			await (await durable()).commit(async (tx) => {
				Object.assign(await tx.doc(DocV1), structuredClone(state));
			}, context);
			await change(PLUGIN, "restart");
			assert.deepEqual(await today(), { ...state, decided: true });
			assert.equal(await directs(), main !== null);
			assert.deepEqual(await (await durable()).snapshot(DocV1, context), state, "still at version 1");
			if (main === null) return;
			await h.close(context);
			plugin.put(V080);
			await t.apply(context);
			const plugins = [plugin.folder, ...["subagents", "tools", "mentions"].map(builtInPlugin)];
			h = await testHarness(t, { plugins, settings: "agent thing" }, context);
			await h.harness(context);
		}
	});

	it("nobody decided is decided by the first message", async () => {
		await leave({ main: null, decided: false, stopping: 0, workers: [] });
		await change(PLUGIN, "restart");
		assert.equal((await today())?.decided, false);
		await directs();
		assert.equal((await today())?.decided, true);
	});

	it("has its limits at every moment of the change, the old version's or today's", async () => {
		await leave(ON);
		const plugins = await h.host.registry(HarnessPlugins, context);
		const seen: string[] = [];
		const directors = (value: ReadonlyMap<string, unknown>) =>
			[...value.keys()].filter((name) => name.endsWith(".director.mode")).join();
		const watch = await plugins.watch(context);
		seen.push(directors(watch.value));
		watch.start(async () => {
			seen.push(directors(plugins.value));
		});
		await change(PLUGIN, "reload");
		await watch.stop();
		assert.deepEqual([...new Set(seen)], ["roam.director.mode", "lamer217.director.mode"]);
	});

	it("gives way to what is stored today", async () => {
		await leave(ON);
		await (await durable()).commit(async (tx) => {
			Object.assign(await tx.doc(DirectorDoc), OFF);
		}, context);
		await change(PLUGIN, "restart");
		assert.deepEqual(await today(), OFF);
		assert.equal(await directs(), false);
		assert.deepEqual(await before(), ON);
	});

	it("counts for a Pi put back to 0.8.0 as it was then, and today's as it is now once it comes forward", async () => {
		await leave(ON);
		await change(PLUGIN, "reload");
		await (await durable()).commit(async (tx) => {
			(await tx.doc(DirectorDoc)).main = null;
		}, context);
		await change(V080, "reload");
		assert.equal(await directs(), true);
		assert.deepEqual(await before(), ON);
		await change(PLUGIN, "reload");
		assert.equal(await directs(), false);
	});

	it("is copied once for all who ask at the same time, and again where the copy failed", async () => {
		await leave(ON);
		const store = await durable();
		let copies = 0;
		const stores: Stores = {
			snapshot: store.snapshot.bind(store) as Stores["snapshot"],
			commit: (work, ctx) => {
				if (copies++ === 0) throw new Error("stopped");
				return store.commit(work, ctx);
			},
		};
		const carriedOver = carryingOver();
		await assert.rejects(carriedOver(stores), /stopped/);
		assert.equal(await today(), undefined);
		const turnOff = async () => {
			await carriedOver(stores);
			await store.commit(async (tx) => {
				(await tx.doc(DirectorDoc)).main = null;
			}, context);
		};
		await Promise.all([turnOff(), carriedOver(stores), carriedOver(stores)]);
		await carriedOver(stores);
		assert.equal(copies, 2);
		assert.deepEqual(await today(), { ...ON, main: null });
	});

	it("isn't made where there was none", async () => {
		const store = await durable();
		await carryingOver()(store);
		assert.equal(await today(), undefined);
		assert.equal(await before(), undefined);
	});
});
