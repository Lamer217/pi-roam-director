// Roles on Auto effort, with the real plugin beside Director and without it: the level a worker's requests really ask for,
// what the judge is asked and how often, and what the director's tools say. The models are the test's own HTTP server.
// Turning Auto effort on and off under a running session is in apply/.

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { ids, ROOT_CONVERSATION as MAIN } from "@earendil-works/pi-roam/v1/testing";
import type { Effort } from "../effort.ts";
import { AutoWorld, type Listed, type Started, sendCall, startCall } from "./auto-world.ts";
import { MAIN_MODEL, MAX_MODEL, WORKER_MODEL } from "./models.ts";
import { AUTO_080, NO_AUTO } from "./plugin.ts";
import { wordsOf } from "./wire.ts";

let w: AutoWorld;
afterEach(async () => {
	const errors = [...w.h.errors];
	await w.close();
	assert.deepEqual(errors, []);
});

const judgedAt = (level: Effort["level"]) => ({ configured: "auto", state: "resolved", level });
const fixedAt = (level: Effort["level"]) => ({ configured: "fixed", state: "resolved", level });

/** A finished worker, started at High on "Find the race."; every other text is judged Low. */
const worker = async () => {
	w = await AutoWorld.make();
	w.wire.judge = (text) => ({ choice: text === "Find the race." ? "high" : "low" });
	const { conversation } = await w.start("one", "Find the race.");
	await w.quiet();
	return conversation;
};

describe("starting a worker of a role on Auto", { skip: NO_AUTO }, () => {
	it("judges the brief alone, before the worker exists, and its first request asks for that level", async () => {
		w = await AutoWorld.make();
		w.wire.judge = () => ({ choice: "high" });
		const started = await w.start("one", "  Find the race.\n");
		assert.deepEqual(started, {
			name: "one",
			role: "good",
			model: w.model("medium"),
			conversation: started.conversation,
			effort: judgedAt("high"),
		});
		await w.quiet();
		assert.deepEqual(w.judged(), ["Find the race."], "once, without the note Director adds to the brief");
		assert.deepEqual(w.levels(), ["high"]);
		const first = w.wire.chats.find(({ model }) => model === WORKER_MODEL)!;
		assert.ok(w.wire.judged[0]!.order < first.order, "judged first");
		assert.match(wordsOf(first), /Find the race\.\n\nYou work for a director/);
		// `late` or a level of its own request would show a request Auto effort had to correct.
		assert.deepEqual(await w.status(started.conversation), {
			auto: true,
			level: "high",
			reason: "judged",
			late: false,
		});
		assert.deepEqual([await w.level(started.conversation), await w.lent(started.conversation)], ["medium", "high"]);
		assert.deepEqual(await w.effort("one"), judgedAt("high"));
		assert.equal((await w.status(MAIN)).auto, false, "the main agent's own is untouched");
	});

	it("starts at the fallback when the judge fails", async () => {
		w = await AutoWorld.make();
		w.wire.judge = () => ({ status: 400 });
		const { effort } = await w.start("one", "Find the race.");
		assert.deepEqual(effort, { configured: "auto", state: "fallback", level: "high", reason: "error" });
		await w.quiet();
		assert.deepEqual(w.levels(), ["high"]);
		assert.deepEqual(await w.effort("one"), effort);
	});

	// Auto effort gives its judge 4 seconds.
	it("starts at the fallback when the judge doesn't answer (slow)", async () => {
		w = await AutoWorld.make();
		w.wire.judge = async () => {
			await w.wire.held("judge");
			return { choice: "low" };
		};
		const { effort } = await w.start("one", "Find the race.");
		assert.deepEqual(effort, { configured: "auto", state: "fallback", level: "high", reason: "timeout" });
		await w.quiet();
		assert.deepEqual(w.levels(), ["high"]);
	});

	it("judges parallel starts together, each for its own worker", async () => {
		w = await AutoWorld.make();
		const asked = Promise.withResolvers<void>();
		w.wire.judge = async (text) => {
			// Answered only once all three were asked.
			if (w.judged().length === 3) asked.resolve();
			await asked.promise;
			return { choice: text };
		};
		const levels = ["low", "medium", "high"] as const;
		const started = await w.direct<Started[]>(
			`return await Promise.all([${levels.map((level) => startCall(`to-${level}`, level)).join(", ")}])`,
		);
		assert.deepEqual(
			started.map(({ effort }) => effort),
			levels.map(judgedAt),
		);
		await w.quiet();
		assert.deepEqual([...w.judged()].sort(), [...levels].sort());
		assert.deepEqual([...w.levels()].sort(), [...levels].sort());
		for (const [at, { conversation }] of started.entries()) {
			assert.equal(await w.lent(conversation), levels[at]);
			assert.equal(await w.level(conversation), "medium", "its role's stays its own");
		}
	});

	it("runs at the role's level, unjudged, on a model with no level Auto can pick", async () => {
		w = await AutoWorld.make();
		await w.saveRole({
			name: "good",
			about: "Judgement",
			model: { ...w.model("medium"), model: ids.model(MAX_MODEL) },
			auto: true,
		});
		const { effort } = await w.start("one", "Find the race.");
		assert.deepEqual(effort, { configured: "auto", state: "unavailable", level: "max", reason: "noLevel" });
		await w.quiet();
		await w.send("one", "Rename it.");
		await w.quiet();
		assert.deepEqual(await w.effort("one"), effort);
		assert.deepEqual(w.levels(), ["max", "max"]);
		assert.deepEqual(w.judged(), []);
	});

	it("asks no judge for a fixed role, or for a start it refuses", async () => {
		w = await AutoWorld.make();
		assert.deepEqual((await w.start("one", "Find the race.", "fast")).effort, fixedAt("medium"));
		await w.quiet();
		await assert.rejects(w.start("one", "Again."), /one exists already/);
		await assert.rejects(w.start("two", "Again.", "none"), /there is no role none/);
		await assert.rejects(w.start("main", "Again."), /main is your own name/);
		assert.deepEqual(w.judged(), []);
		assert.deepEqual(w.levels(), ["medium"]);
		assert.deepEqual(await w.effort("one"), fixedAt("medium"));
	});
});

describe("the next message to a worker on Auto", { skip: NO_AUTO }, () => {
	it("is judged once before it is sent to a finished one, whose run starts at that level", async () => {
		const conversation = await worker();
		assert.deepEqual(await w.send("one", "Rename it."), { sent: true, resumed: true });
		await w.quiet();
		assert.deepEqual(w.judged(), ["Find the race.", "Rename it."]);
		assert.deepEqual(w.levels(), ["high", "low"]);
		const last = w.wire.chats.findLast(({ model }) => model === WORKER_MODEL)!;
		assert.ok(w.wire.judged[1]!.order < last.order, "judged first");
		assert.deepEqual([await w.level(conversation), await w.lent(conversation)], ["medium", "low"]);
		assert.deepEqual(await w.effort("one"), judgedAt("low"));
	});

	it("is judged for a paused one, and for one whose run failed", async () => {
		await worker();
		w.hold("open");
		await w.send("one", "Rename it.");
		await w.wire.reached("open");
		await w.direct(`return await tools.lamer217__director__pause({ name: "one" })`);
		w.work = () => ({ status: 400 });
		w.wire.judge = () => ({ choice: "medium" });
		assert.equal((await w.send("one", "Go on.")).resumed, true);
		await w.quiet();
		const { workers } = await w.direct<Listed>("return await tools.lamer217__director__list({})");
		assert.equal(workers[0]?.state, "failed");
		w.work = () => ({ say: "Done." });
		w.wire.judge = () => ({ choice: "high" });
		assert.equal((await w.send("one", "Try again.")).resumed, true);
		await w.quiet();
		assert.deepEqual(w.judged(), ["Find the race.", "Rename it.", "Go on.", "Try again."]);
		assert.deepEqual([w.levels()[1], w.levels().at(-1)], ["low", "high"]);
		assert.ok(
			w
				.levels()
				.slice(2, -1)
				.every((level) => level === "medium"),
			String(w.levels()),
		);
	});

	it("joins a run under way at its level, unjudged", async () => {
		const conversation = await worker();
		w.wire.judge = () => ({ choice: "medium" });
		w.hold("open");
		await w.send("one", "Find the other.");
		await w.wire.reached("open");
		w.wire.judge = () => ({ choice: "low" });
		assert.deepEqual(await w.send("one", "And rename it."), { sent: true, resumed: false });
		assert.deepEqual(await w.effort("one"), judgedAt("medium"));
		w.wire.release("open");
		await w.quiet();
		assert.deepEqual(w.judged(), ["Find the race.", "Find the other."]);
		assert.ok(wordsOf(w.wire.chats.findLast(({ model }) => model === WORKER_MODEL)!).includes("And rename it."));
		assert.deepEqual([...new Set(w.levels().slice(1))], ["medium"]);
		assert.equal(await w.lent(conversation), "medium");
	});

	it("is judged also after a plain one from another worker, which isn't", async () => {
		const conversation = await worker();
		// With Pi's own tool, past Director; once, as the answer to it comes back to the one that wrote.
		const code = `return await tools.pi__subagents__tools__send({ to: "one", message: "Look at mine." })`;
		let told = false;
		w.work = (chat) => {
			if (told || !wordsOf(chat).includes("Tell the other.")) return { say: "Done." };
			told = true;
			return { call: "codemode", args: { code } };
		};
		await w.start("two", "Tell the other.", "fast");
		await w.wire.until(() =>
			w.wire.chats.some((chat) => chat.model === WORKER_MODEL && wordsOf(chat).includes("Look at mine.")),
		);
		await w.quiet();
		const last = () =>
			w.wire.chats.findLast((chat) => chat.model === WORKER_MODEL && wordsOf(chat).includes("Find the race."))!;
		assert.ok(wordsOf(last()).includes("Look at mine."));
		assert.equal(last().level, "high", "the level judged last");
		assert.deepEqual(w.judged(), ["Find the race."]);

		assert.deepEqual(await w.send("one", "Rename it."), { sent: true, resumed: true });
		await w.quiet();
		assert.deepEqual(w.judged(), ["Find the race.", "Rename it."]);
		assert.ok(wordsOf(last()).includes("Rename it."));
		assert.equal(last().level, "low");
		assert.equal(await w.lent(conversation), "low");
	});

	it("is judged once when two are sent at the same time: the second joins the first's run", async () => {
		await worker();
		const sent = await w.direct<{ resumed: boolean }[]>(
			`return await Promise.all([${sendCall("one", "Rename it.")}, ${sendCall("one", "And that one.")}])`,
		);
		assert.deepEqual(
			sent.map(({ resumed }) => resumed),
			[true, false],
		);
		await w.quiet();
		assert.deepEqual(w.judged(), ["Find the race.", "Rename it."]);
		assert.deepEqual([...new Set(w.levels().slice(1))], ["low"]);
	});

	it("leaves the level of a run a person starts while it is judged", async () => {
		const conversation = await worker();
		w.wire.judge = async (text) => {
			if (text === "Rename it.") await w.wire.held("judge");
			return { choice: text === "Rename it." ? "low" : "medium" };
		};
		w.hold("open");
		const sent = w.send("one", "Rename it.");
		await w.wire.until(() => w.judged().includes("Rename it."));
		const person = await w.person("Wait, look at this.", conversation);
		await w.wire.reached("open");
		w.wire.release("judge");
		assert.deepEqual(await sent, { sent: true, resumed: false });
		assert.equal(await w.lent(conversation), "medium");
		w.wire.release("open");
		assert.equal((await person.wait(context)).status, "done");
		await w.quiet();
		assert.deepEqual([...new Set(w.levels().slice(1))], ["medium"], "the person's run and what joined it");
		assert.deepEqual(w.judged(), ["Find the race.", "Rename it.", "Wait, look at this."]);
	});

	it("written by a person in the worker's own view is judged by Auto effort, once", async () => {
		const conversation = await worker();
		await (await w.person("Thanks, now rename it.", conversation)).wait(context);
		await w.quiet();
		assert.deepEqual(w.judged(), ["Find the race.", "Thanks, now rename it."]);
		assert.deepEqual(w.levels(), ["high", "low"]);
	});

	it("doesn't undo the level a person picked for the worker", async () => {
		const conversation = await worker();
		await w.pick(conversation, w.model("low"));
		await w.send("one", "Rename it.");
		await w.quiet();
		assert.deepEqual(w.judged(), ["Find the race."]);
		assert.deepEqual(w.levels(), ["high", "low"]);
		assert.deepEqual(await w.effort("one"), fixedAt("low"));
	});
});

describe("while the judge reads", { skip: NO_AUTO }, () => {
	const LIST = "tools.lamer217__director__list({})";
	const pauseCall = (name: string) => `tools.lamer217__director__pause({ name: "${name}" })`;
	/** What each call came to: `ok`, or its refusal. */
	const outcomes = (...calls: string[]) =>
		`return (await Promise.allSettled([${calls.join(", ")}])).map((each) => each.status === "fulfilled" ? "ok" : String(each.reason))`;
	/** Finished workers, each started at High; from now on the judge holds back every answer until `judge` opens. */
	const resting = async (...names: string[]) => {
		w = await AutoWorld.make();
		w.wire.judge = () => ({ choice: "high" });
		await w.direct(outcomes(...names.map((name) => startCall(name, `start ${name}`))));
		await w.quiet();
		w.wire.judged.length = 0;
		w.wire.judge = async () => {
			await w.wire.held("judge");
			return { choice: "low" };
		};
	};
	/** `count` more workers of the fixed role, all under way until `open` opens. */
	const working = async (count: number) => {
		w.hold("open");
		const names = Array.from({ length: count }, (_, n) => `w${n}`);
		const made = await w.direct<string[]>(outcomes(...names.map((name) => startCall(name, `run ${name}`, "fast"))));
		assert.deepEqual([...new Set(made)], ["ok"]);
	};

	it("sends to different workers are judged side by side, each once", async () => {
		await resting("one", "two");
		// Answered only once both were asked: one after the other, the first would run into Auto effort's 4 seconds.
		w.wire.judge = async (text) => {
			await w.wire.until(() => w.judged().length === 2);
			return { choice: text === "to one" ? "low" : "medium" };
		};
		assert.deepEqual(await w.direct(outcomes(sendCall("one", "to one"), sendCall("two", "to two"))), ["ok", "ok"]);
		await w.quiet();
		assert.deepEqual([await w.effort("one"), await w.effort("two")], [judgedAt("low"), judgedAt("medium")]);
		assert.deepEqual([...w.judged()].sort(), ["to one", "to two"]);
	});

	it("a pause, a start and a list of others go on", async () => {
		await resting("one");
		await working(1);
		const said = w.direct<string[]>(`const order = [];
const note = (what, call) => call.then(() => order.push(what), (error) => order.push(what + ": " + error));
await Promise.all([
	note("send", ${sendCall("one", "next")}),
	note("start", ${startCall("three", "run three", "fast")}),
	note("pause", ${pauseCall("w0")}),
	note("list", ${LIST}),
]);
return order;`);
		// The judge answers once the others are through: the new worker runs and the paused one doesn't.
		await w.wire.until(() => w.wire.chats.some((chat) => wordsOf(chat).includes("run three")));
		await w.idle(await w.named("w0"));
		w.wire.release("judge");
		const order = await said;
		assert.equal(order.at(-1), "send", String(order));
		assert.deepEqual([...order].sort(), ["list", "pause", "send", "start"]);
		w.wire.release("open");
		await w.quiet();
		assert.deepEqual(await w.effort("one"), judgedAt("low"));
	});

	it("a slot is kept for the worker, and a start past the limit is refused before the judge gets its brief", async () => {
		await resting("one");
		await working(10);
		const said = w.direct<{ free: number; late: string[] }>(`const sent = ${sendCall("one", "next")};
let free = 2;
for (let n = 0; n < 100 && free === 2; n++) ({ free } = await ${LIST});
const late = await Promise.allSettled([${startCall("a", "brief a")}, ${startCall("b", "brief b")}, ${LIST}]);
await sent;
return { free, late: late.map(({ value, reason }) => reason === undefined ? String(value.free) : String(reason)) };`);
		await w.wire.until(() => w.judged().length === 2);
		w.wire.release("judge");
		const { free, late } = await said;
		assert.equal(free, 1, "the send's own");
		assert.equal(late.filter((each) => /the most at once/.test(each)).length, 1, String(late));
		assert.equal(w.judged().filter((text) => text.startsWith("brief")).length, 1);
		w.wire.release("open");
		await w.quiet();
	});

	it("a send that then finds the limit reached or the mode off sends nothing, nor does such a start begin", async () => {
		await resting("one", "two");
		await working(11);
		const two = await w.named("two");
		const refused = async (text: string, meanwhile: () => Promise<unknown>) => {
			const said = w.direct<string[]>(outcomes(sendCall("one", text)));
			await w.wire.until(() => w.judged().includes(text));
			await meanwhile();
			w.wire.release("judge");
			const [why] = await said;
			assert.ok(!w.wire.chats.some((chat) => chat.model === WORKER_MODEL && wordsOf(chat).includes(text)));
			return why;
		};
		// A person takes the last slot by writing to a worker, whose level Auto effort then judges as well.
		assert.match(
			(await refused("past the limit", async () => {
				await w.person("Look at this.", two);
				await w.wire.until(() => w.judged().includes("Look at this."));
			}))!,
			/the most at once/,
		);
		w.wire.release("open");
		await w.quiet();
		w.wire.judge = async () => {
			await w.wire.held("again");
			return { choice: "low" };
		};
		const said = w.direct<string[]>(outcomes(sendCall("one", "without the mode"), startCall("three", "nor this")));
		await w.wire.until(() => w.judged().includes("without the mode") && w.judged().includes("nor this"));
		await w.leave();
		w.wire.release("again");
		for (const why of await said) assert.match(why, /only while Director mode is on/);
		await w.quiet();
		assert.ok(
			!w.wire.chats.some((chat) => chat.model === WORKER_MODEL && wordsOf(chat).includes("without the mode")),
		);
		await assert.rejects(w.named("three"));
	});

	it("two starts of one name bring the judge one brief", async () => {
		await resting();
		w.wire.judge = () => ({ choice: "high" });
		const said = await w.direct<string[]>(
			outcomes(startCall("one", "first brief"), startCall("one", "second brief")),
		);
		assert.equal(said[0], "ok");
		assert.match(said[1]!, /one exists already/);
		await w.quiet();
		assert.deepEqual(w.judged(), ["first brief"]);
	});

	it("a pause calls off the worker's start or messages, and gives name and slot back", async () => {
		await resting("one");
		const why = /paused before this began\. Nothing was started or sent/;
		const [first, second, paused] = await w.direct<string[]>(
			outcomes(sendCall("one", "next"), sendCall("one", "and next"), pauseCall("one")),
		);
		assert.match(first!, why);
		assert.match(second!, why);
		assert.equal(paused, "ok");
		const start = await w.direct<{
			kept: number;
			free: number;
			outcomes: string[];
		}>(`const started = ${startCall("two", "brief two")};
started.catch(() => {});
let kept = 12;
for (let n = 0; n < 100 && kept === 12; n++) kept = (await ${LIST}).free;
const [paused, starting] = await Promise.allSettled([${pauseCall("two")}, started]);
return { kept, free: (await ${LIST}).free, outcomes: [String(paused.reason ?? "ok"), String(starting.reason ?? "ok")] };`);
		assert.deepEqual([start.kept, start.free, start.outcomes[0]], [11, 12, "ok"]);
		assert.match(start.outcomes[1]!, why);
		assert.deepEqual(w.levels(), ["high"], "nothing but the first start");

		w.wire.judge = () => ({ choice: "low" });
		assert.deepEqual((await w.start("two", "brief two")).effort, judgedAt("low"));
		await w.quiet();
	});

	it("a start Pi then refuses leaves its level to no fixed one of that name", async () => {
		await resting();
		w.wire.judge = () => ({ choice: "high" });
		const nowhere = `tools.lamer217__director__start({ name: "one", role: "good", task: "brief", folder: "/nowhere/at/all" })`;
		assert.match((await w.direct<string[]>(outcomes(nowhere)))[0]!, /can't be placed/);
		assert.deepEqual(w.judged(), ["brief"]);
		assert.deepEqual((await w.start("one", "brief", "fast")).effort, fixedAt("medium"));
		await w.quiet();
		assert.deepEqual(w.levels(), ["medium"]);
		assert.deepEqual(await w.effort("one"), fixedAt("medium"));
	});

	it("a start Pi refuses for a name taken just then leaves the one that has it alone", async () => {
		await resting();
		w.wire.judge = () => ({ choice: "high" });
		// Past Director's last check: Pi's own spawn waits.
		const brief = `Look at ${w.wire.gate("spawn")}`;
		const said = w.direct<string[]>(outcomes(startCall("shared", brief)));
		await w.wire.reached("spawn");
		const other = await w.register("shared", w.model("medium"));
		w.wire.release("spawn");
		assert.match((await said)[0]!, /shared exists already/);
		assert.deepEqual(w.judged(), [brief]);
		assert.deepEqual(await w.status(other), { auto: false, level: null, reason: null, late: false });
		assert.deepEqual([await w.level(other), await w.lent(other)], ["medium", "medium"]);
		const { workers } = await w.direct<Listed>(`return await ${LIST}`);
		assert.deepEqual(workers, [], "and it is no worker of the director's");
	});

	/** How a worker stands, which a message that never reached it must not change. */
	const stands = async (conversation: ConversationKey) => ({
		status: await w.status(conversation),
		agent: await w.lent(conversation),
	});

	it("a send refused once the mode is off leaves the worker as it was", async () => {
		await resting("one");
		const one = await w.named("one");
		const before = await stands(one);
		assert.deepEqual(before, { status: { auto: true, level: "high", reason: "judged", late: false }, agent: "high" });
		const said = w.direct<string[]>(outcomes(sendCall("one", "next")));
		await w.wire.until(() => w.judged().includes("next"));
		await w.leave();
		w.wire.release("judge");
		assert.match((await said)[0]!, /only while Director mode is on/);
		assert.deepEqual(await stands(one), before);
		assert.deepEqual(w.levels(), ["high"], "nothing but the start");
	});

	it("a send Pi itself refuses leaves the worker as it was", async () => {
		await resting("one");
		w.wire.judge = () => ({ choice: "low" });
		const one = await w.named("one");
		const before = await stands(one);
		const said = w.direct<string[]>(outcomes(sendCall("one", `Look at ${w.wire.gate("send")}`)));
		await w.wire.reached("send");
		assert.equal(await w.lent(one), "low", "judged, and about to be sent");
		await w.archive(one);
		w.wire.release("send");
		assert.match((await said)[0]!, /may no longer archive/);
		assert.deepEqual(await stands(one), before);
		assert.deepEqual(w.levels(), ["high"], "nothing but the start");
	});

	it("Stop on the main agent cancels a start and a send, for good", async () => {
		await resting("one");
		const said = w.direct(outcomes(sendCall("one", "next"), startCall("two", "brief two")));
		said.catch(() => {});
		await w.wire.until(() => w.judged().length === 2);
		await w.stop();
		await assert.rejects(said);
		w.wire.release("judge");
		await w.quiet();
		assert.deepEqual(w.levels(), ["high"], "nothing but the first start");
		assert.equal((await w.direct<Listed>(`return await ${LIST}`)).free, 12);
		w.wire.judge = () => ({ choice: "low" });
		assert.deepEqual((await w.start("two", "brief two")).effort, judgedAt("low"));
		await w.quiet();
	});
});

it("a role's change reaches only workers started later", { skip: NO_AUTO }, async () => {
	const conversation = await worker();
	const good = { name: "good", about: "Judgement" };
	await w.saveRole({ ...good, model: w.model("low") });
	assert.deepEqual(await w.effort("one"), judgedAt("high"));
	w.wire.judge = () => ({ choice: "medium" });
	await w.send("one", "Rename it.");
	await w.quiet();
	assert.equal(await w.lent(conversation), "medium", "still judged");
	assert.deepEqual((await w.start("two", "Find the race.")).effort, fixedAt("low"));
	await w.quiet();

	await w.saveRole({ ...good, model: w.model("low"), auto: true });
	assert.deepEqual(await w.effort("two"), fixedAt("low"));
	assert.deepEqual((await w.start("three", "Find the race.")).effort, judgedAt("medium"));
	await w.quiet();
	assert.deepEqual(w.judged(), ["Find the race.", "Rename it.", "Find the race."]);
});

// Auto effort 0.8 has another name than the one Director looks for: it is there, and never asked.
for (const [beside, auto] of [
	["without Auto effort", null],
	["beside Auto effort 0.8", AUTO_080],
] as const)
	it(`${beside}, a role on Auto runs at its fixed level, unjudged, and the tools say so`, async () => {
		w = await AutoWorld.make({ auto });
		const off = { configured: "auto", state: "unavailable", level: "medium" };
		const started = await w.start("one", "Find the race.");
		assert.deepEqual([started.model, started.effort], [w.model("medium"), off]);
		await w.quiet();
		assert.deepEqual(await w.effort("one"), off);
		assert.deepEqual(await w.send("one", "Rename it."), { sent: true, resumed: true });
		await w.quiet();
		assert.deepEqual((await w.start("two", "Find it.", "fast")).effort, fixedAt("medium"));
		await w.quiet();
		await w.pick(started.conversation, w.model("low"));
		assert.deepEqual(await w.effort("one"), { ...off, level: "low" });
		assert.deepEqual(w.levels(), ["medium", "medium", "medium"]);
		assert.deepEqual(w.judged(), []);
	});

it("a fixed level the model doesn't have is reported as the one it runs at", async () => {
	w = await AutoWorld.make({ auto: null });
	const model = { ...w.model("medium"), model: ids.model(MAIN_MODEL) };
	await w.saveRole({ name: "fast", about: "Small jobs", model });
	assert.deepEqual((await w.start("one", "Find it.", "fast")).effort, fixedAt("high"));
	await w.quiet();
	assert.deepEqual(await w.effort("one"), fixedAt("high"));
});
