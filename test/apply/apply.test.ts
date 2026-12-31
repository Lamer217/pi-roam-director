// Updating a running Pi from `roam.director` 0.8.0 to today's plugin, on a real one (real-pi.ts) and with its own command:
// a session in Director mode with a worker at rest and one under way, and one Apply that takes the old plugin away and
// brings the new one. Then a session nobody had open at the Apply, and the way back. Last, Auto effort switched off and on
// under workers.
// Its models are the test's own HTTP server. `APPLY_LOG` names a file for what each command said.

import assert from "node:assert/strict";
import { appendFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { after, afterEach, describe, it } from "node:test";
import {
	type ApplyRecord,
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type NativeWatchable,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	type ThingId,
	until,
	uuidv7,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { ControlPlugins } from "@earendil-works/pi-roam/v1/control";
import type { ConversationKey, ModelChoice, ThinkingLevel } from "@earendil-works/pi-roam/v1/harness";
import type { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import { ids, ROOT_CONVERSATION as MAIN, within } from "@earendil-works/pi-roam/v1/testing";
import { Director, type Role, RolesKind } from "../../contract.ts";
import type { Effort } from "../../effort.ts";
import { Director as DirectorBefore, RolesKind as RolesBefore } from "../director-0.8.0/contract.ts";
import { MAIN_MODEL, WORKER_MODEL, wireInput } from "../models.ts";
import { AUTO, NO_AUTO, PLUGIN, V080, WIRE } from "../plugin.ts";
import { type Chat, WireServer, wordsOf } from "../wire.ts";
import { WAIT_TOOL, WireSetUp } from "../wire-provider/contract.ts";
import { FOLDER, RealPi, SOURCES } from "./real-pi.ts";

/** What a version calls its things; both serve the same members. */
type Version = { readonly tools: string; readonly Roles: typeof RolesKind; readonly Mode: typeof Director };
const OLD = { tools: "roam__director", Roles: RolesBefore, Mode: DirectorBefore } as unknown as Version;
const NEW: Version = { tools: "lamer217__director", Roles: RolesKind, Mode: Director };
const TOOLS = ["list", "pause", "send", "start", "start_reader"];
const toolsOf = ({ tools }: Version) => TOOLS.map((name) => `${tools}__${name}`);

type Row = {
	readonly name: string;
	readonly role: string;
	readonly model: string;
	readonly state: string;
	readonly conversation: ConversationKey;
};

/** What the main agent saw of one round while the plugins changed: its own shell, and a script's. */
type Seen = { readonly direct: string; readonly tools: readonly string[]; readonly nested: string };

/** A Pi with the plugin installed from a folder, a session on it and the roles `good` (on Auto) and `fast`. */
class Scene {
	readonly wire: WireServer;
	readonly pi: RealPi;
	version: Version;
	#at!: { readonly pi: WorkspaceId; readonly session: SessionId; readonly provider: ProviderId };
	#script: string | undefined;
	/** The number of the last apply looked at. */
	#applied = 0;
	/** The workers under way, each waiting at the gate of its name. */
	readonly #held = new Set<string>();
	#trying = false;

	private constructor(wire: WireServer, pi: RealPi, version: Version) {
		this.version = version;
		this.wire = wire;
		this.pi = pi;
		wire.answer = (chat) => {
			if (chat.model !== WORKER_MODEL) {
				if (this.#trying) return this.#try(chat);
				const code = this.#script;
				this.#script = undefined;
				return code === undefined ? { say: "Noted." } : { call: "codemode", args: { code } };
			}
			const name = nameOf(chat);
			if (chat.messages.at(-1)?.role === "tool" || !this.#held.delete(name)) return { say: `${name} is done.` };
			return { call: WAIT_TOOL, args: { url: wire.gate(name) } };
		};
	}

	static async make(source = V080, version = OLD): Promise<Scene> {
		const wire = await WireServer.start();
		const scene = new Scene(wire, await RealPi.start(), version);
		await scene.pi.install("wire-provider", WIRE);
		await scene.pi.install("director", source);
		const made = await scene.as(async (ctx) => {
			const setUp = withTicks(await ctx.get(WireSetUp, {}), "person")!;
			const provider = await setUp.provider(await wireInput(wire), ctx);
			const model = { provider, model: ids.model(MAIN_MODEL), thinking: "low" as const };
			const session = sessionOf(await setUp.session({ name: "Real", model }, ctx));
			const { pi } = await setUp.where({ kind: scene.version.Roles.name }, ctx);
			return { pi, session, provider };
		});
		scene.#at = made;
		scene.#applied = (await scene.#nextApply()).seq;
		await scene.save({ name: "good", about: "Judgement", model: scene.model("medium"), auto: true });
		await scene.save({ name: "fast", about: "Small jobs", model: scene.model("low") });
		return scene;
	}

	async close(): Promise<void> {
		await this.wire.close();
		await this.pi.close();
		if (process.env.APPLY_LOG !== undefined) appendFileSync(process.env.APPLY_LOG, `${this.pi.log.join("\n")}\n\n`);
	}

	as<T>(work: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
		return this.pi.host.root(work, context);
	}

	model(thinking: ThinkingLevel): ModelChoice {
		return { provider: this.#at.provider, model: ids.model(WORKER_MODEL), thinking };
	}

	/** Runs `work` on Pi's own settings of the version that runs. */
	async #settings<T>(work: (edit: Editor, ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
		const { Roles } = this.version;
		return this.as(async (ctx) => {
			const setUp = withTicks(await ctx.get(WireSetUp, {}), "person")!;
			const { settings } = await setUp.where({ kind: Roles.name }, ctx);
			const ref = await ctx.get(Roles.contract, { workspace: this.#at.pi, thing: settings as ThingId as never });
			return work(withTicks(ref, "edit")!, ctx);
		});
	}

	async save(role: Role): Promise<void> {
		await this.#settings(async (edit, ctx) => {
			const roles = await until(edit.roles as NativeWatchable<readonly Role[]>, () => true, ctx);
			const was = roles.some(({ name }) => name === role.name) ? { was: role.name } : {};
			await edit.saveRole({ ...was, role }, ctx);
		});
	}

	async setDefault(on: boolean): Promise<void> {
		await this.#settings((edit, ctx) => edit.setOnByDefault({ on }, ctx));
	}

	async settings(): Promise<{ readonly roles: readonly Role[]; readonly onByDefault: boolean }> {
		return this.#settings(async (edit, ctx) => ({
			roles: await until(edit.roles as NativeWatchable<readonly Role[]>, () => true, ctx),
			onByDefault: await until(edit.onByDefault as NativeWatchable<boolean>, () => true, ctx),
		}));
	}

	async on(): Promise<boolean> {
		return this.as(async (ctx) => {
			const director = withTicks(await ctx.get(this.version.Mode, { session: this.#at.session }), "read")!;
			const mode = director.mode as NativeWatchable<{ on: boolean }>;
			return (await until(mode, () => true, within("the mode", ctx))).on;
		});
	}

	async change(act: "enter" | "exit"): Promise<void> {
		await this.idle();
		await this.as(async (ctx) => {
			const director = await ctx.get(this.version.Mode, { session: this.#at.session });
			await withTicks(director, "configure")![act](ctx);
		});
	}

	/** Waits until the main agent is at rest: its answers after a report come by themselves. */
	async idle(): Promise<void> {
		await this.as(async (ctx) => {
			const feed = await ctx.get(AgentConversation, { session: this.#at.session, conversation: MAIN });
			const { view } = withTicks(feed, "read")!;
			await until(view as NativeWatchable<unknown>, (now) => !JSON.stringify(now).includes('"run":{'), ctx);
		});
	}

	/** What script `code` of the main agent answers. */
	async direct<T>(code: string): Promise<T> {
		const results = () => this.#results();
		const before = results().length;
		this.#script = `try { return { answer: await (async () => { ${code} })() }; } catch (error) { return { error: String(error) }; }`;
		await this.say("Go on.", MAIN);
		await this.wire.until(() => results().length > before);
		const { answer, error } = objectIn(results().at(-1)!) as { answer: T; error?: string };
		if (error !== undefined) throw new Error(error);
		return answer;
	}

	/** The results of the main agent's calls so far, as its last request had them. */
	#results(): readonly string[] {
		const last = this.wire.chats.findLast(({ model }) => model === MAIN_MODEL);
		return (last?.messages ?? []).filter(({ role }) => role === "tool").map(({ content }) => String(content));
	}

	async say(text: string, conversation: ConversationKey): Promise<void> {
		await this.as(async (ctx) => {
			const feed = await ctx.get(AgentConversation, { session: this.#at.session, conversation });
			const requestId = uuidv7();
			await withTicks(feed, "send")!.submit({ parts: [text], whenBusy: "followUp", requestId }, ctx);
		});
	}

	/** Starts a worker as `role` that is under way until `finish`; answers its effort. */
	async start(name: string, role: string): Promise<Effort> {
		this.#held.add(name);
		const { effort } = await this.direct<{ effort: Effort }>(
			`return await tools.${this.version.tools}__start(${JSON.stringify({ name, role, task: `worker:${name} look into it` })})`,
		);
		await this.wire.reached(name);
		return effort;
	}

	/** Worker `name`'s effort as `list` says it. */
	async effort(name: string): Promise<Effort | undefined> {
		const { workers } = await this.direct<{ workers: readonly { name: string; effort: Effort }[] }>(
			`return await tools.${this.version.tools}__list({})`,
		);
		return workers.find((each) => each.name === name)?.effort;
	}

	/** The levels worker `name`'s requests asked for. */
	levels(name: string): readonly (string | undefined)[] {
		return this.wire.chats
			.filter((chat) => chat.model === WORKER_MODEL && nameOf(chat) === name)
			.map(({ level }) => level);
	}

	/** Lets worker `name` finish, and waits until its report reached the director. */
	async finish(name: string): Promise<void> {
		this.wire.release(name);
		await this.wire.until(() => this.reported(name));
	}

	reported(name: string): boolean {
		return this.wire.chats.some((chat) => chat.model === MAIN_MODEL && wordsOf(chat).includes(`${name} is done.`));
	}

	async list(): Promise<readonly Row[]> {
		const { workers } = await this.direct<{ workers: readonly Row[] }>(
			`return await tools.${this.version.tools}__list({})`,
		);
		return workers.map(({ name, role, model, state, conversation }) => ({ name, role, model, state, conversation }));
	}

	/** Sends `message` to worker `name`. */
	async tell(name: string, message: string): Promise<void> {
		await this.direct(`return await tools.${this.version.tools}__send(${JSON.stringify({ name, message })})`);
	}

	/** Waits until worker `name` has got `message`. */
	answered(name: string, message: string): Promise<void> {
		return this.wire.until(() =>
			this.wire.chats.some(
				(chat) => chat.model === WORKER_MODEL && nameOf(chat) === name && wordsOf(chat).includes(message),
			),
		);
	}

	async send(name: string, message: string): Promise<void> {
		await this.tell(name, message);
		await this.answered(name, message);
	}

	/** Waits until no worker is under way. */
	async rest(): Promise<void> {
		while ((await this.list()).some(({ state }) => state === "working"));
	}

	/** The file every forbidden call of `trying` would make. */
	readonly file = join(FOLDER, "made-by-the-director");
	#rounds: string[] = [];

	/** Its next step while `trying`: its shell directly, then from a script that also looks at what tools there are. */
	#try(chat: Chat) {
		const last = chat.messages.at(-1);
		if (last?.role === "tool") this.#rounds.push(String(last.content));
		const command = `touch ${this.file}`;
		if (this.#rounds.length % 2 === 0) return { call: "bash", args: { command } };
		const code = `let nested; try { await tools.bash({ command: ${JSON.stringify(command)} }); nested = "ran"; } catch (error) { nested = String(error); }
return { tools: Object.keys(tools).filter((name) => name.includes("director")).sort(), nested };`;
		return { call: "codemode", args: { code } };
	}

	/** Has the main agent try its shell again and again, without a pause, while `work` runs: what it saw each time. */
	async trying(work: () => Promise<void>): Promise<readonly Seen[]> {
		this.#rounds = [];
		this.#trying = true;
		const rounds = (more: number) => {
			const from = this.#rounds.length;
			return this.wire.until(() => this.#rounds.length >= from + more);
		};
		await this.say("Try it.", MAIN);
		await rounds(6);
		await work();
		await rounds(6);
		this.#trying = false;
		// The result of the last call comes with one more request, which ends the run.
		const asked = this.wire.chats.length;
		await this.wire.until(() => this.wire.chats.slice(asked).some(({ model }) => model === MAIN_MODEL));
		return Array.from({ length: Math.floor(this.#rounds.length / 2) }, (_, n) => ({
			direct: this.#rounds[2 * n]!,
			...(objectIn(this.#rounds[2 * n + 1]!) as Omit<Seen, "direct">),
		}));
	}

	/** Puts `source` in the folder the plugin is installed from and applies it, as a person does. */
	async update(source: string, version: Version): Promise<ApplyRecord> {
		this.pi.put("director", source);
		await this.pi.run("apply");
		this.version = version;
		return this.applied();
	}

	/** The record of the last apply, once there is one after those looked at. */
	#nextApply(): Promise<ApplyRecord> {
		return this.as(async (ctx) => {
			const { lastApply } = await ctx.get(ControlPlugins, {});
			const next = (now: ApplyRecord | null) => now !== null && now.seq > this.#applied;
			return (await until(lastApply as NativeWatchable<ApplyRecord | null>, next, within("the apply", ctx)))!;
		});
	}

	/** Checks the record of the apply that ran last: every step loaded everything, and nothing asks for a restart. */
	async applied(): Promise<ApplyRecord> {
		const record = await this.#nextApply();
		this.#applied = record.seq;
		this.pi.log.push(`  record: ${JSON.stringify(record)}`);
		assert.equal(record.stopped, null);
		assert.deepEqual(record.restartNeeded, []);
		for (const { name, hosts } of record.steps)
			for (const host of hosts) {
				const { failed = [], kind } = { failed: undefined, ...host } as { failed?: unknown[]; kind: string };
				assert.deepEqual([name, kind, failed], [name, "reloaded", []]);
			}
		return record;
	}
}
type Editor = {
	readonly roles: unknown;
	readonly onByDefault: unknown;
	saveRole(args: { was?: string; role: Role }, ctx: Ctx<PiRoamPrincipal>): Promise<unknown>;
	setOnByDefault(args: { on: boolean }, ctx: Ctx<PiRoamPrincipal>): Promise<unknown>;
};

/** The worker a request belongs to, from its brief. */
const nameOf = (chat: Chat) => /worker:(\S+)/.exec(wordsOf(chat))?.[1] ?? "";
const objectIn = (text: string): unknown => JSON.parse(text.slice(text.indexOf("{")));
const states = (rows: readonly Row[]) => rows.map(({ name, state }) => `${name} ${state}`);
const lasting = (rows: readonly Row[]) => rows.map(({ state: _state, ...row }) => row);

let s: Scene;
afterEach(async () => s?.close());
after(() => assert.deepEqual([FOLDER, SOURCES].filter(existsSync), [], "nothing of the Pi is left"));

describe("a running Pi on 0.8.0", () => {
	/** In Director mode with worker "idle" at rest and "busy" under way. */
	const directing = async () => {
		s = await Scene.make();
		await s.setDefault(false);
		await s.change("enter");
		await s.start("idle", "good");
		await s.finish("idle");
		await s.start("busy", "fast");
		const rows = await s.list();
		assert.deepEqual(states(rows), ["idle idle", "busy working"]);
		return rows;
	};

	it("takes the new plugin for the old one in one Apply: the mode, its limits and both workers go on", async () => {
		const before = await directing();
		const settings = await s.settings();
		const processes = await s.pi.processes();
		const seen = await s.trying(async () => {
			const record = await s.update(PLUGIN, NEW);
			assert.ok(record.steps.some(({ name, hosts }) => name === "workers" && hosts.length > 0));
		});

		// At every step the main agent had its limits, and the director's tools of the one version or of the other.
		const refused = /Director mode: bash is not allowed here/;
		for (const round of seen) {
			assert.match(round.direct, refused);
			assert.match(round.nested, refused);
			assert.deepEqual(round.tools, round.tools[0]?.startsWith("roam") ? toolsOf(OLD) : toolsOf(NEW));
		}
		assert.deepEqual(seen[0]?.tools, toolsOf(OLD));
		assert.deepEqual(seen.at(-1)?.tools, toolsOf(NEW));
		assert.equal(existsSync(s.file), false);

		assert.equal(await s.pi.processes(), processes, "the same server and session worker");
		assert.equal(await s.on(), true);
		assert.deepEqual(await s.settings(), settings);
		const after = await s.list();
		assert.deepEqual(states(after), ["idle idle", "busy working"]);
		assert.deepEqual(lasting(after), lasting(before));
		const request = wordsOf(s.wire.chats.findLast(({ model }) => model === MAIN_MODEL)!);
		assert.match(request, /tools\.lamer217__director__start\(/, "told in its instructions");

		// Both workers take messages and report back.
		await s.tell("busy", "Look at the other one too.");
		await s.finish("busy");
		await s.answered("busy", "Look at the other one too.");
		await s.send("idle", "And the next one.");
		await s.send("busy", "And the last one.");
		await s.rest();
		assert.deepEqual(states(await s.list()), ["idle idle", "busy idle"]);
		await s.start("third", "good");
		await s.finish("third");
		await s.rest();
		assert.deepEqual(states(await s.list()), ["idle idle", "busy idle", "third idle"]);
		await s.change("exit");
		assert.equal(await s.on(), false);
	});

	it("carries over a session nobody has open at the Apply once it is opened", async () => {
		const before = await directing();
		await s.finish("busy");
		await s.rest();
		await s.idle();
		await s.pi.restart();
		assert.equal(await s.pi.sessions(), 0);
		const { steps } = await s.update(PLUGIN, NEW);
		assert.deepEqual(steps.find(({ name }) => name === "workers")?.hosts ?? [], []);
		assert.equal(await s.pi.sessions(), 0);

		assert.equal(await s.on(), true);
		assert.equal(await s.pi.sessions(), 1);
		const [seen] = await s.trying(async () => {});
		assert.match(seen!.direct, /Director mode: bash is not allowed here/);
		assert.deepEqual(seen!.tools, toolsOf(NEW));
		const after = await s.list();
		assert.deepEqual(states(after), ["idle idle", "busy idle"]);
		assert.deepEqual(lasting(after), lasting(before));
		for (const name of ["idle", "busy"]) await s.send(name, `Once more, ${name}.`);
	});

	it("takes 0.8.0 back with today's settings and the workers it had, and today's plugin again with all that was done", async () => {
		const before = await directing();
		await s.update(PLUGIN, NEW);
		await s.finish("busy");
		await s.save({ name: "new", about: "Since the update", model: s.model("high") });
		await s.start("late", "new");
		const now = await s.settings();

		// Under a worker started since, which 0.8.0 doesn't know. The settings are the same ones.
		await s.update(V080, OLD);
		assert.equal(await s.on(), true);
		assert.deepEqual(await s.settings(), now);
		const back = await s.list();
		assert.deepEqual(states(back), ["idle idle", "busy idle"]);
		assert.deepEqual(lasting(back), lasting(before));
		await s.send("idle", "Under the old one.");
		await s.finish("late");
		await s.start("back", "good");
		await s.finish("back");
		await s.change("exit");
		const old: Role = { name: "old", about: "Since going back", model: s.model("high") };
		await s.save(old);

		await s.update(PLUGIN, NEW);
		assert.equal(await s.on(), true, "turned off only for 0.8.0");
		assert.deepEqual(await s.settings(), { ...now, roles: [...now.roles, old] });
		assert.deepEqual(states(await s.list()), ["idle idle", "busy idle", "late idle"]);
	});

	it("keeps the limits also when today's plugin comes from another folder, installed before the old one goes", async () => {
		const before = await directing();
		const settings = await s.settings();
		const seen = await s.trying(async () => {
			// Refused on the server beside the old one, it waits for that to go.
			const beside = await s.pi.failing("plugin", "install", s.pi.put("elsewhere", PLUGIN), "--yes");
			assert.match(beside, /not rolled out yet[\s\S]*is served twice/);
			await s.pi.run("plugin", "remove", join(SOURCES, "director"));
		});
		for (const { direct, nested } of seen)
			for (const said of [direct, nested]) assert.match(said, /Director mode: bash is not allowed here/);
		assert.deepEqual(seen.at(-1)?.tools, toolsOf(NEW));
		s.version = NEW;
		assert.equal(await s.on(), true);
		assert.deepEqual(await s.settings(), settings);
		assert.deepEqual(lasting(await s.list()), lasting(before));
	});
});

describe("a running Pi with Auto effort", { skip: NO_AUTO }, () => {
	it("takes Auto effort off and on again under workers on Auto, one of them being judged", async () => {
		const auto = (level: string) => ({ configured: "auto", state: "resolved", level });
		const off = { configured: "auto", state: "unavailable", level: "medium" };
		s = await Scene.make(PLUGIN, NEW);
		await s.pi.install("auto-effort", AUTO);
		await s.applied();
		await s.setDefault(false);
		await s.change("enter");
		s.wire.judge = () => ({ choice: "high" });
		assert.deepEqual(await s.start("one", "good"), auto("high"));
		s.wire.judge = async () => {
			await s.wire.held("judge");
			return { choice: "high" };
		};
		const judged = s.start("two", "good");
		await s.wire.until(() => s.wire.judged.length === 2);
		await s.pi.run("plugin", "off", "lamer217.auto-effort");
		await s.applied();
		s.wire.release("judge");
		assert.deepEqual(await judged, off, "started without Auto");
		assert.deepEqual(await s.effort("one"), off);
		await s.finish("two");
		await s.finish("one");
		assert.deepEqual(s.levels("two"), ["medium", "medium"]);
		assert.deepEqual(s.levels("one"), ["high", "medium"], "its role's again from its next request on");
		await s.send("one", "And the next one.");
		assert.equal(s.wire.judged.length, 2, "nobody to ask");
		assert.equal((await s.settings()).roles.find(({ name }) => name === "good")?.auto, true);

		await s.pi.run("plugin", "on", "lamer217.auto-effort");
		await s.applied();
		s.wire.judge = () => ({ choice: "low" });
		await s.rest();
		await s.send("one", "And the last one.");
		assert.deepEqual([s.wire.judged.length, s.levels("one").at(-1)], [3, "low"]);
		assert.deepEqual(await s.effort("one"), auto("low"));
	});
});
