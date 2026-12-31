// The settings of an install of `roam.director`, the plugin's name up to 0.8, once it is updated, and back: written by the
// old versions' own code (director-0.2.0, -0.3.0, -0.8.0) on a real server, whose plugin is then changed in place in one
// Apply. They stay the same things with the same stored values. Then what comes over from 0.9.0 (director-0.9.0), which
// had settings of another name.

import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { afterEach, describe, it } from "node:test";
import { inspect } from "node:util";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type NativeWatchable,
	nul,
	type PersonId,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	type ThingId,
	ThingsList,
	union,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import type { ModelChoice, ThinkingLevel } from "@earendil-works/pi-roam/v1/harness";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import { callerKey, makeWorkspace, People, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids, type TestServer, testServer } from "@earendil-works/pi-roam/v1/testing";
import { FIRST_ROLES, type Role, RolesKind } from "../contract.ts";
import { Imports } from "../import-0.9.0.ts";
import { AutoValues, ListValues, StoredAuto, StoredRoles } from "../stored-settings.ts";
import { RolesKindV1, RolesKindV2, RolesKind as RolesKindV3 } from "./director-0.8.0/contract.ts";
import { RolesKind as RolesKind090 } from "./director-0.9.0/contract.ts";
import { directorPlugin as plugin090 } from "./director-0.9.0/plugin.ts";
import { edited, type Install, PLUGIN, updatable, V020, V030, V080, V090 } from "./plugin.ts";

/** Every version's kind reads and writes as today's: only what a role may hold differs. */
const old = {
	[V020]: RolesKindV1,
	[V030]: RolesKindV2,
	[V080]: RolesKindV3,
	[V090]: RolesKind090,
} as unknown as Record<string, typeof RolesKind>;
type Settings = { readonly roles: readonly Role[]; readonly onByDefault: boolean };

/** The values of 0.9.0's settings: `null` where nobody set them. */
const List090 = plugin090.thingValue(RolesKind090, "list", {
	version: 1,
	schema: union([ListValues, nul()]),
	empty: null,
});
const Auto090 = plugin090.thingValue(RolesKind090, "auto", {
	version: 1,
	schema: union([AutoValues, nul()]),
	empty: null,
});

const model = (thinking: ThinkingLevel, name = "m"): ModelChoice => ({
	provider: ids.thing("provider", ModelProvider),
	model: ids.model(name),
	thinking,
});
const good: Role = { name: "good", about: "Judgement", model: model("medium") };
const fast: Role = { name: "fast", about: "Small jobs", model: model("low") };
const auto = (role: Role): Role => ({ ...role, auto: true });

/** An install at `version`, on which every step runs as the server. */
class Pi {
	server!: TestServer;
	readonly #install: Install;
	#kind: typeof RolesKind;

	private constructor(version: string) {
		this.#install = updatable(version);
		this.#kind = old[version] ?? RolesKind;
	}

	static async at(version: string): Promise<Pi> {
		const pi = new Pi(version);
		pi.server = await testServer({ plugins: [pi.#install.folder] }, context);
		return pi;
	}

	/** `version` in place of the one that runs, in one Apply or by a restart. */
	async change(version: string, how: "apply" | "restart" = "apply"): Promise<void> {
		this.#install.put(version);
		this.#kind = old[version] ?? RolesKind;
		if (how === "restart") return this.restart();
		const { steps } = await this.server.apply(context);
		assert.deepEqual(
			steps.flatMap(({ hosts }) => hosts).flatMap((host) => ("failed" in host ? host.failed : [])),
			[],
		);
	}

	async restart(): Promise<void> {
		assert.deepEqual(this.server.errors, []);
		this.server = await this.server.restart(context);
	}

	as<T>(work: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
		return this.server.host.root(work, context);
	}

	/** The settings things of the version that runs that live at `workspace` or come down to it, once `done`. */
	rows(workspace: WorkspaceId, from: "" | "here" = "", kind = this.#kind.name, done = 0) {
		return this.as(async (ctx) => {
			const { list } = await ctx.get(ThingsList, { workspace, kind, from });
			return (await until(list, ({ rows }) => rows.length >= done, ctx)).rows;
		});
	}

	/** Runs `work` on the settings that live at `workspace`. */
	async edit<T>(
		work: (edit: Editing, now: Settings, ctx: Ctx<PiRoamPrincipal>) => Promise<T>,
		workspace: WorkspaceId = PI_WORKSPACE,
	): Promise<T> {
		const [row] = await this.rows(workspace, "here", undefined, 1);
		return this.as(async (ctx) => {
			const ref = await ctx.get(this.#kind.contract, { workspace, thing: row!.thing as never });
			const edit = withTicks(ref, "edit")!;
			const roles = await until(edit.roles as NativeWatchable<readonly Role[]>, () => true, ctx);
			const on = edit.onByDefault as NativeWatchable<boolean> | undefined;
			return work(edit, { roles, onByDefault: on?.value ?? true }, ctx);
		});
	}

	read(workspace?: WorkspaceId): Promise<Settings> {
		return this.edit(async (_edit, now) => now, workspace);
	}

	project(name: string, workspace: WorkspaceId = PI_WORKSPACE): Promise<WorkspaceId> {
		return this.as(async (ctx) => {
			const things = await ctx.get(Things, {});
			const { person } = await (await ctx.get(People, {})).owner({}, ctx);
			const at = workspace === PI_WORKSPACE ? await things.pi({}, ctx) : workspace;
			const input = { folder: ids.folder(tmpdir()) };
			const by = { kind: "person", person } as const;
			return (await makeWorkspace(things, Project, { workspace: at, name, input, by }, ctx)).workspace;
		});
	}

	session(name: string): Promise<WorkspaceId> {
		return this.as(async (ctx) => {
			const things = await ctx.get(Things, {});
			const { person } = await (await ctx.get(People, {})).owner({}, ctx);
			const input = { model: null, location: null };
			const by = { kind: "person", person } as const;
			const workspace = await things.pi({}, ctx);
			return (await makeWorkspace(things, SessionWorkspace, { workspace, name, input, by }, ctx)).workspace;
		});
	}

	/** Settings of `workspace`'s own. */
	override(workspace: WorkspaceId, input: Partial<Settings>): Promise<ThingId> {
		return this.as(async (ctx) => {
			const place = withTicks(await ctx.get(Workspace, { workspace }), "make")!;
			return (await place.makeThing({ kind: this.#kind.name, name: "Director", input }, ctx)).thing;
		});
	}

	archive(workspace: WorkspaceId, archived: boolean): Promise<unknown> {
		return this.as(async (ctx) =>
			withTicks(await ctx.get(Workspace, { workspace: PI_WORKSPACE }), "move")!.archiveWorkspace(
				{ workspace, archived },
				ctx,
			),
		);
	}

	/** Every settings row at `workspace` and coming down to it, of today's kind and of 0.9.0's: kind, thing, from. */
	async everyRow(workspace: WorkspaceId = PI_WORKSPACE) {
		const kinds = [RolesKind.name, RolesKind090.name];
		const rows = await Promise.all(kinds.map((kind) => this.rows(workspace, "", kind)));
		return rows.flatMap((each, n) => each.map(({ thing, from }) => ({ kind: kinds[n], thing, from })));
	}

	/** Makes `person` an editor of `thing` alone. */
	async share(workspace: WorkspaceId, thing: ThingId, person: PersonId): Promise<void> {
		await this.as(async (ctx) => {
			const place = withTicks(await ctx.get(Workspace, { workspace }), "share")!;
			await place.setRole({ party: { kind: "person", person }, role: "editor", thing }, ctx);
		});
	}

	person(name: string): Promise<PersonId> {
		return this.as(async (ctx) => {
			const people = await ctx.get(People, {});
			const { person } = await people.owner({}, ctx);
			return people.createPerson({ name, madeBy: { kind: "person", person } }, ctx);
		});
	}

	/** What `person` may do with `thing`, as Pi decides it; `null`: nothing. */
	may(workspace: WorkspaceId, thing: ThingId, person: PersonId): Promise<unknown> {
		return this.as(async (ctx) => {
			const things = await ctx.get(Things, {});
			const at = workspace === PI_WORKSPACE ? await things.pi({}, ctx) : workspace;
			const key = callerKey({ kind: "person", person, name: "" });
			return things.answerOf({ workspace: at, thing, callerKey: key }, ctx);
		});
	}

	/** Sets the values of 0.9.0's settings at `workspace`, as if only the others had never been set. */
	async set090(values: { list: ListValues | null; auto: AutoValues | null }, workspace: WorkspaceId = PI_WORKSPACE) {
		const [row] = await this.rows(workspace, "here", RolesKind090.name, 1);
		await this.as(async (ctx) => {
			await List090.start(row!.thing as never, values.list, ctx);
			await Auto090.start(row!.thing as never, values.auto, ctx);
		});
	}

	/** Waits until everything of 0.9.0's was imported. */
	async imported(): Promise<void> {
		const [row] = await this.rows(PI_WORKSPACE, "here", RolesKind090.name, 1);
		await this.as(async (ctx) => {
			const imports = await ctx.get(Imports, {});
			while (!(await imports.has({ thing: row!.thing, part: "places" }, ctx))) await soon();
		});
	}

	/** Whether Director's settings apply at `workspace`: some that aren't disabled there. */
	async applies(workspace: WorkspaceId): Promise<boolean> {
		return (await this.rows(workspace)).some(({ hidden }) => !hidden);
	}

	/** Disables what comes down to `workspace`, or enables it again. */
	async show(workspace: WorkspaceId, shown: boolean): Promise<void> {
		const above = (await this.rows(workspace)).filter(({ from }) => from !== null).at(-1)!;
		await this.as(async (ctx) =>
			withTicks(await ctx.get(Workspace, { workspace }), "hide")!.hideThing({ thing: above.thing, shown }, ctx),
		);
	}
}
const soon = () => new Promise((done) => setTimeout(done, 20));
type Editing = {
	saveRole(args: { was?: string; role: Role }, ctx: Ctx<PiRoamPrincipal>): Promise<unknown>;
	removeRole(args: { name: string }, ctx: Ctx<PiRoamPrincipal>): Promise<unknown>;
	setOnByDefault(args: { on: boolean }, ctx: Ctx<PiRoamPrincipal>): Promise<unknown>;
};

let pi: Pi;
/** The failures of a version that stops on purpose: it is tried again and again. */
const stopped = () => {
	const errors = pi.server.errors as unknown[];
	assert.deepEqual(
		errors.splice(0).filter((error) => !inspect(error, { depth: 5 }).includes("Error: stopped")),
		[],
	);
};
afterEach(async () => {
	const { errors } = pi.server;
	await pi.server.close(context);
	assert.deepEqual(errors, []);
});

/** `good` and `fast` as given, saved over the roles of a new install. */
const save = (roles: readonly Role[], onByDefault?: boolean) =>
	pi.edit(async (edit, now, ctx) => {
		for (const role of roles) {
			const was = now.roles.some(({ name }) => name === role.name) ? { was: role.name } : {};
			await edit.saveRole({ ...was, role }, ctx);
		}
		if (onByDefault !== undefined) await edit.setOnByDefault({ on: onByDefault }, ctx);
	});

const input = { roles: [auto(good), fast], onByDefault: false };

describe("the settings of an older version", () => {
	it("of 0.2.0 are the same, with the default for new chats, through restarts and another Apply", async () => {
		pi = await Pi.at(V020);
		await save([good, fast]);
		await pi.change(PLUGIN);
		const then = { roles: [good, fast], onByDefault: true };
		assert.deepEqual(await pi.read(), then);
		await pi.server.apply(context);
		await pi.restart();
		await pi.restart();
		assert.deepEqual(await pi.read(), then);
	});

	it("of 0.3.0 are the same after a restart, and it reads what is changed today", async () => {
		pi = await Pi.at(V030);
		await save([good, fast], false);
		await pi.change(PLUGIN, "restart");
		assert.deepEqual(await pi.read(), { roles: [good, fast], onByDefault: false });
		await save([auto(good)]);
		assert.deepEqual(await pi.read(), { roles: [auto(good), fast], onByDefault: false });
		await pi.change(V030, "restart");
		assert.deepEqual(await pi.read(), { roles: [good, fast], onByDefault: false });
	});

	it("of 0.8.0 stay the same things with the same values and people, there and back", async () => {
		pi = await Pi.at(V080);
		await save([auto(good), fast], false);
		const [shop, docs, gone] = [await pi.project("Shop"), await pi.project("Docs"), await pi.project("Gone")];
		const till = await pi.project("Till", shop);
		const chat = await pi.session("Chat");
		const other = { roles: [], onByDefault: true };
		await pi.override(shop, input);
		await pi.override(till, other);
		await pi.override(gone, input);
		await pi.override(chat, other);
		const places = [PI_WORKSPACE, shop, till, docs, chat];
		const rows = () => Promise.all([...places, gone].map((place) => pi.everyRow(place)));
		const values = () => Promise.all([PI_WORKSPACE, shop, till, chat].map((place) => pi.read(place)));
		const [ada, bob] = [await pi.person("Ada"), await pi.person("Bob")];
		const [whole] = await pi.rows(PI_WORKSPACE, "here");
		const [own] = await pi.rows(shop, "here");
		await pi.share(PI_WORKSPACE, whole!.thing, ada);
		await pi.share(shop, own!.thing, bob);
		const people = () =>
			Promise.all(
				[ada, bob].flatMap((each) => [pi.may(PI_WORKSPACE, whole!.thing, each), pi.may(shop, own!.thing, each)]),
			);
		const then = { rows: await rows(), values: await values(), people: await people() };
		// One row in Pi, and one of its own in each place that has settings: today's kind alone.
		assert.deepEqual(
			then.rows.map((each) => each.filter(({ from }) => from === null).length),
			[1, 1, 1, 0, 1, 1],
		);
		assert.ok(then.rows.flat().every(({ kind }) => kind === "roam.director.roles"));
		const [adaWhole, , bobWhole, bobShop] = then.people;
		assert.ok(adaWhole !== null && bobWhole === null && bobShop !== null);
		await pi.archive(gone, true);

		await pi.change(PLUGIN);
		await pi.archive(gone, false);
		assert.deepEqual(await pi.read(gone), input, "at once");
		const same = async () => {
			assert.deepEqual(await rows(), then.rows);
			assert.deepEqual(await people(), then.people);
		};
		await same();
		assert.deepEqual(await values(), then.values);

		// What is changed today is what 0.8.0 reads, and the other way round.
		const third: Role = { name: "third", about: "", model: null };
		await save([auto(fast), third], true);
		await pi.edit((edit, _now, ctx) => edit.removeRole({ name: "good" }, ctx), shop);
		const now = [
			{ roles: [auto(fast), auto(good), third], onByDefault: true },
			{ ...input, roles: [fast] },
			other,
			other,
		];
		await pi.restart();
		assert.deepEqual(await values(), now);
		await pi.change(V080);
		await same();
		assert.deepEqual(await values(), now);
		await save([good], false);
		await pi.change(PLUGIN, "restart");
		await same();
		now[0] = { roles: [auto(fast), good, third], onByDefault: false };
		assert.deepEqual(await values(), now);
	});

	it("stay disabled where they were, there and below, and can be enabled again", async () => {
		pi = await Pi.at(V080);
		await save([good]);
		const shop = await pi.project("Shop");
		const till = await pi.project("Till", shop);
		const docs = await pi.project("Docs");
		await pi.show(shop, false);
		await pi.override(docs, input);
		const where = async () => Promise.all([shop, till, docs].map((place) => pi.applies(place)));
		await pi.change(PLUGIN);
		assert.deepEqual(await where(), [false, false, true]);
		await pi.show(shop, true);
		await pi.restart();
		assert.deepEqual(await where(), [true, true, true]);
	});
});

describe("the settings of a new install", () => {
	it("are one thing with the first roles, which a project overrides, and 0.8.0 can open them", async () => {
		pi = await Pi.at(PLUGIN);
		assert.deepEqual(await pi.read(), { roles: FIRST_ROLES, onByDefault: true });
		const shop = await pi.project("Shop");
		await pi.override(shop, input);
		assert.deepEqual(await pi.read(shop), input);
		await pi.restart();
		const rows = await pi.everyRow(shop);
		assert.deepEqual(
			rows.map(({ kind, from }) => [kind, from === null]),
			[
				["roam.director.roles", false],
				["roam.director.roles", true],
			],
		);
		await save([auto(good)]);
		await pi.change(V080);
		assert.deepEqual(await pi.everyRow(shop), rows);
		assert.deepEqual(await pi.read(), { roles: [FIRST_ROLES[0], auto(good)], onByDefault: true });
		assert.deepEqual(await pi.read(shop), input);
	});

	it("keep the names, versions and schemas 0.8.0 stored them with", () => {
		// Never change these: Pi would make a second settings row, or 0.8.0 couldn't open what is stored.
		assert.equal(RolesKind.name, "roam.director.roles");
		assert.deepEqual(
			[StoredRoles, StoredAuto].map((value) => {
				const { kind, Values } = value["~owner"];
				const { name, version, fingerprint } = Values as unknown as Record<string, unknown>;
				return [kind, name, version, fingerprint];
			}),
			[
				["roam.director.roles", "roam.director.list", 2, "911c57d0a2d8fafd"],
				["roam.director.roles", "roam.director.auto", 1, "940d5827fcedf242"],
			],
		);
	});
});

describe("what was set on 0.9.0", () => {
	const none = { roles: [], onByDefault: false };

	it("counts instead of what was there before, also when it is off or empty, and once", async () => {
		pi = await Pi.at(V080);
		await save([auto(good), fast], true);
		const [shop, docs] = [await pi.project("Shop"), await pi.project("Docs")];
		await pi.override(shop, input);
		await pi.override(docs, input);
		const before = await Promise.all([PI_WORKSPACE, shop, docs].map((place) => pi.rows(place, "here")));
		await pi.change(V090);
		await pi.edit(async (edit, now, ctx) => {
			for (const { name } of now.roles) await edit.removeRole({ name }, ctx);
			await edit.setOnByDefault({ on: false }, ctx);
		});
		await pi.edit((edit, _now, ctx) => edit.saveRole({ was: "good", role: good }, ctx), shop);
		await pi.read(docs);
		await pi.change(PLUGIN);
		await pi.imported();
		assert.deepEqual(await pi.read(), none);
		assert.deepEqual(await pi.read(shop), { roles: [good, fast], onByDefault: false }, "off Auto since");
		assert.deepEqual(await pi.read(docs), input);
		assert.deepEqual(await Promise.all([PI_WORKSPACE, shop, docs].map((place) => pi.rows(place, "here"))), before);

		// What is changed or removed today stays so, also after 0.9.0 was there again.
		await save([good], true);
		await pi.as(async (ctx) => {
			const place = withTicks(await ctx.get(Workspace, { workspace: docs }), "move")!;
			await place.removeThing({ thing: before[2]![0]!.thing }, ctx);
		});
		const now = { roles: [good], onByDefault: true };
		await pi.restart();
		assert.deepEqual(await pi.read(), now);
		await pi.change(V090);
		assert.deepEqual(await pi.read(), none, "0.9.0's own are as they were");
		await pi.change(PLUGIN);
		await pi.imported();
		await pi.restart();
		assert.deepEqual(await pi.read(), now);
		assert.deepEqual(await pi.rows(docs, "here"), []);
	});

	it("leaves alone what wasn't set there, each of the two values by itself", async () => {
		pi = await Pi.at(V080);
		await save([auto(good), fast], false);
		const [list, onlyAuto, nothing] = [await pi.project("List"), await pi.project("Auto"), await pi.project("None")];
		for (const place of [list, onlyAuto, nothing]) await pi.override(place, input);
		await pi.change(V090);
		await pi.set090({ list: null, auto: null });
		await pi.set090({ list: { roles: [fast, good], onByDefault: true }, auto: null }, list);
		await pi.set090({ list: null, auto: [] }, onlyAuto);
		await pi.set090({ list: null, auto: null }, nothing);
		await pi.change(PLUGIN);
		await pi.imported();
		assert.deepEqual(await pi.read(), { roles: [fast, auto(good)], onByDefault: false });
		assert.deepEqual(await pi.read(list), { roles: [fast, auto(good)], onByDefault: true });
		assert.deepEqual(await pi.read(onlyAuto), { roles: [good, fast], onByDefault: false });
		assert.deepEqual(await pi.read(nothing), input);
	});

	it("makes one override where a project has settings of 0.9.0 alone, what wasn't set there from above", async () => {
		pi = await Pi.at(V090);
		await save([auto(good), fast], false);
		const shop = await pi.project("Shop");
		const till = await pi.project("Till", shop);
		const docs = await pi.project("Docs");
		const gone = await pi.project("Gone");
		await pi.override(shop, { roles: [auto(fast)], onByDefault: true });
		for (const place of [till, docs, gone]) await pi.override(place, input);
		await pi.set090({ list: null, auto: null }, till);
		await pi.set090({ list: null, auto: [] }, docs);
		await pi.archive(gone, true);
		await pi.change(PLUGIN);
		await pi.imported();
		const whole = { roles: [fast, auto(good)], onByDefault: false };
		assert.deepEqual(await pi.read(), whole);
		assert.deepEqual(await pi.read(shop), { roles: [auto(fast)], onByDefault: true });
		assert.deepEqual(await pi.read(till), { roles: [auto(fast)], onByDefault: true });
		assert.deepEqual(await pi.read(docs), { roles: [fast, good], onByDefault: false });

		// A project archived then has none of its own when it is back, now or later.
		await pi.archive(gone, false);
		await pi.restart();
		await pi.imported();
		await pi.restart();
		assert.deepEqual(await pi.rows(gone, "here"), []);
		assert.equal((await pi.rows(gone, "here", RolesKind090.name)).length, 1, "0.9.0's own stays");
		for (const place of [shop, till, docs]) assert.equal((await pi.rows(place, "here")).length, 1);
	});

	/** 0.9.0 on top of 0.8.0: `Shop` has settings of both, `Docs` of 0.9.0 alone. */
	const both = async () => {
		pi = await Pi.at(V080);
		await save([fast], true);
		const [shop, docs] = [await pi.project("Shop"), await pi.project("Docs")];
		await pi.override(shop, { roles: [fast], onByDefault: true });
		await pi.change(V090);
		await pi.read(shop);
		await save([auto(good)], false);
		await pi.edit((edit, _now, ctx) => edit.setOnByDefault({ on: false }, ctx), shop);
		await pi.override(docs, input);
		return { shop, docs };
	};
	const whole = { roles: [fast, auto(good)], onByDefault: false };
	/** Today's plugin whose import stops each time right before it first writes down `parts` as imported. */
	const stopping = (...parts: ("list" | "auto")[]) => {
		const said = `await imports.add({ thing: source, parts: [${parts.map((part) => `"${part}"`).join(", ")}] }, ctx);`;
		const first = `if (!(await imports.has({ thing: source, part: "${parts[0]}" }, ctx))) throw new Error("stopped");`;
		return edited("import-0.9.0.ts", said, `${first}\n${said}`);
	};

	it("is imported to the end when it stopped between two places, and what was changed meanwhile stays", async () => {
		const { shop, docs } = await both();
		const each = "for (const place of (await once(children, ctx)).rows)";
		await pi.change(edited("import-0.9.0.ts", each, `throw new Error("stopped");\n${each}`));
		while ((await pi.read()).onByDefault) await soon();
		while (pi.server.errors.length === 0) await soon();
		assert.deepEqual(await pi.read(), whole);
		assert.deepEqual(await pi.rows(docs, "here"), []);
		const now = { roles: [fast], onByDefault: true };
		await pi.edit(async (edit, _now, ctx) => {
			await edit.removeRole({ name: "good" }, ctx);
			await edit.setOnByDefault({ on: true }, ctx);
		});
		await pi.change(PLUGIN);
		await pi.imported();
		stopped();
		assert.deepEqual(await pi.read(), now);
		assert.deepEqual(await pi.read(shop), { roles: [fast], onByDefault: false });
		assert.deepEqual(await pi.read(docs), input);
	});

	it("is imported once when it stopped before that was written down, also into an override made for it", async () => {
		const { shop, docs } = await both();
		// The whole Pi's list first, whose value is there then.
		await pi.change(stopping("list"));
		while ((await pi.read()).onByDefault) await soon();
		while (pi.server.errors.length === 0) await soon();
		assert.deepEqual((await pi.read()).roles, [fast, good], "the list alone");
		await pi.change(stopping("list", "auto"));
		await pi.rows(docs, "here", undefined, 1);
		while (pi.server.errors.length === 0) await soon();
		assert.deepEqual(await pi.read(), whole);
		const made = await pi.rows(docs, "here");
		assert.deepEqual(await pi.read(docs), input);
		await pi.edit((edit, _now, ctx) => edit.removeRole({ name: "good" }, ctx), docs);
		await pi.change(PLUGIN);
		await pi.imported();
		stopped();
		assert.deepEqual(await pi.rows(docs, "here"), made);
		assert.deepEqual(await pi.read(docs), { roles: [fast], onByDefault: false });
		assert.deepEqual(await pi.read(shop), { roles: [fast], onByDefault: false });
		assert.deepEqual(await pi.read(), whole);
	});

	it("leaves a value changed, or an override removed, between its write and the end of its import", async () => {
		const { shop } = await both();
		// The list was written, and is changed before the import goes on.
		await pi.change(stopping("list"));
		while ((await pi.read()).onByDefault) await soon();
		while (pi.server.errors.length === 0) await soon();
		await pi.edit((edit, _now, ctx) => edit.setOnByDefault({ on: true }, ctx));
		stopped();
		await pi.change(stopping("auto"));
		// Then the roles on Auto are, and are changed back to what they were before the import.
		while ((await pi.read()).roles[1]?.auto !== true) await soon();
		while (pi.server.errors.length === 0) await soon();
		assert.deepEqual(await pi.read(), { roles: [fast, auto(good)], onByDefault: true });
		await save([good]);
		stopped();
		// The project's list is written, and its settings are removed.
		await pi.change(stopping("list"));
		while ((await pi.read(shop)).onByDefault) await soon();
		while (pi.server.errors.length === 0) await soon();
		await pi.as(async (ctx) => {
			const place = withTicks(await ctx.get(Workspace, { workspace: shop }), "move")!;
			await place.removeThing({ thing: (await pi.rows(shop, "here"))[0]!.thing }, ctx);
		});
		await pi.change(PLUGIN);
		await pi.imported();
		stopped();
		await pi.restart();
		assert.deepEqual(await pi.read(), { roles: [fast, good], onByDefault: true });
		assert.deepEqual(await pi.rows(shop, "here"), []);
	});
});
