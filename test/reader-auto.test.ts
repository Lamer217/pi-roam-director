// Account readers beside Auto effort: a reader never is on Auto nor judged, whatever the director's own conversation is
// on, and it shares names and slots with the workers whose briefs the judge reads.

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { ROOT_CONVERSATION as MAIN } from "@earendil-works/pi-roam/v1/testing";
import { AutoWorld, isReader, type Listed, readerCall, startCall } from "./auto-world.ts";
import { MAIN_MODEL, WORKER_MODEL } from "./models.ts";
import { NO_AUTO } from "./plugin.ts";

const ANSWER = { untrusted: true, status: "ok", site: "x", action: "search", items: [], links: [], warning: null };
const LIST = "tools.lamer217__director__list({})";

let w: AutoWorld;
afterEach(async () => {
	const errors = [...w.h.errors];
	await w.close();
	assert.deepEqual(errors, []);
});

describe("an account reader with Auto effort", { skip: NO_AUTO }, () => {
	it("runs unjudged at the session's own level while the director's conversation is on Auto", async () => {
		w = await AutoWorld.make({ accounts: true });
		await w.turnAutoOn(MAIN);
		w.wire.judge = () => ({ choice: "high" });
		// Answers once the worker started after it runs, so the list in between shows the reader at work.
		w.read = async () => {
			await w.wire.until(() => w.wire.chats.some(({ model }) => model === WORKER_MODEL));
			return { call: "reply", args: ANSWER };
		};
		const said = await w.direct<{
			listed: Listed;
			effort: unknown;
			answer: unknown;
		}>(`const reader = ${readerCall("reader", "Search X.")};
let listed;
do listed = await ${LIST}; while (!listed.workers.some(({ state }) => state === "working"));
const { effort } = await ${startCall("one", "Find the race.")};
return { listed, effort, answer: await reader };`);
		assert.deepEqual(said.answer, { name: "reader", result: ANSWER });
		assert.deepEqual(
			said.listed.workers.map(({ name, effort }) => ({ name, effort })),
			[{ name: "reader", effort: { configured: "fixed", state: "resolved", level: "low" } }],
		);
		assert.equal(said.listed.free, 11, "counted once");
		assert.deepEqual(
			said.effort,
			{ configured: "auto", state: "resolved", level: "high" },
			"a role's Auto works beside it",
		);
		await w.quiet();

		assert.deepEqual(w.judged(), ["Go on.", "Find the race."], "never the reader's task");
		const own = w.wire.chats.filter(({ model }) => model === MAIN_MODEL);
		assert.deepEqual([...new Set(own.filter(isReader).map(({ level }) => level))], ["low"]);
		assert.equal(own.find((chat) => !isReader(chat))?.level, "high", "the director's own is judged");
		assert.deepEqual(await w.status(await w.named("reader")), {
			auto: false,
			level: null,
			reason: null,
			late: false,
		});
		assert.equal((await w.direct<Listed>(`return await ${LIST}`)).free, 12);
	});

	it("can't take the name of a start whose brief the judge reads", async () => {
		w = await AutoWorld.make({ accounts: true });
		w.wire.judge = async () => {
			await w.wire.until(() => w.wire.chats.some(({ model }) => model === WORKER_MODEL));
			return { choice: "high" };
		};
		const { refused, effort } = await w.direct<{
			refused: string;
			effort: unknown;
		}>(`const start = ${startCall("one", "Find the race.")};
while ((await ${LIST}).free === 12);
const refused = await ${readerCall("one", "Search X.")}.then(() => "started", String);
await ${startCall("two", "Rename it.", "fast")};
return { refused, effort: (await start).effort };`);
		assert.match(refused, /one exists already/);
		assert.deepEqual(effort, { configured: "auto", state: "resolved", level: "high" });
		await w.quiet();
		assert.ok(!w.wire.chats.some(isReader));
	});

	it("keeps its name when a second reader of that name is refused", async () => {
		w = await AutoWorld.make({ accounts: true });
		w.read = async () => {
			await w.wire.until(() => w.wire.chats.some(({ model }) => model === WORKER_MODEL));
			return { call: "reply", args: ANSWER };
		};
		const { refused, answer } = await w.direct<{
			refused: string[];
			answer: unknown;
		}>(`const first = ${readerCall("reader", "Search X.")};
const refused = [];
for (const call of [() => ${readerCall("reader", "Again.")}, () => ${startCall("reader", "Take the name.")}])
	refused.push(await call().then(() => "started", String));
await ${startCall("two", "Rename it.", "fast")};
return { refused, answer: await first };`);
		for (const why of refused) assert.match(why, /reader exists already/);
		assert.deepEqual(answer, { name: "reader", result: ANSWER });
		assert.deepEqual(w.judged(), []);
		await w.quiet();
	});
});
