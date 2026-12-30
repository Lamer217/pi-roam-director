// What the settings of an install of `roam.director`, the plugin's name up to 0.8, become once it is updated: written by
// the old versions' own code (director-0.2.0, -0.3.0, -0.8.0) on a real server, whose plugin is then changed in place in
// one Apply. Nothing of the old name may change, so that the old version put back finds all of it.

import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { afterEach, describe, it } from "node:test";
import { inspect } from "node:util";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type NativeWatchable,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	type ThingId,
	ThingsList,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import type { ModelChoice, ThinkingLevel } from "@earendil-works/pi-roam/v1/harness";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import { makeWorkspace, People, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids, type TestServer, testServer } from "@earendil-works/pi-roam/v1/testing";
import { FIRST_ROLES, type Role, RolesKind } from "../contract.ts";
import { RolesKindV1, RolesKindV2, RolesKind as RolesKindV3 } from "./director-0.8.0/contract.ts";
import { edited, type Install, PLUGIN, updatable, V020, V030, V080 } from "./plugin.ts";

/** Every version's kind reads and writes as today's: only what a role may hold differs. */
const old = { [V020]: RolesKindV1, [V030]: RolesKindV2, [V080]: RolesKindV3 } as unknown as Record<
	string,
	typeof RolesKind
>;
type Settings = { readonly roles: readonly Role[]; readonly onByDefault: boolean };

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
type Editing = {
	saveRole(args: { was?: string; role: Role }, ctx: Ctx<PiRoamPrincipal>): Promise<unknown>;
	removeRole(args: { name: string }, ctx: Ctx<PiRoamPrincipal>): Promise<unknown>;
	setOnByDefault(args: { on: boolean }, ctx: Ctx<PiRoamPrincipal>): Promise<unknown>;
};

let pi: Pi;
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

describe("the settings of the whole Pi", () => {
	it("of 0.2.0 count at once, and stay through restarts and another Apply", async () => {
		pi = await Pi.at(V020);
		await save([good, fast]);
		await pi.change(PLUGIN);
		const then = { roles: [good, fast], onByDefault: true };
		assert.deepEqual(await pi.read(), then);
		await pi.server.apply(context);
		await pi.restart();
		await pi.restart();
		assert.deepEqual(await pi.read(), then);
		await pi.change(V020, "restart");
		assert.deepEqual((await pi.read()).roles, then.roles, "as they were for the old one");
	});

	it("of 0.3.0 count at once after a restart, with the default for new chats", async () => {
		pi = await Pi.at(V030);
		await save([good, fast], false);
		await pi.change(PLUGIN, "restart");
		assert.deepEqual(await pi.read(), { roles: [good, fast], onByDefault: false });
		await save([auto(good)]);
		assert.deepEqual(await pi.read(), { roles: [auto(good), fast], onByDefault: false });
	});

	it("of 0.8.0 keep every role, Auto and the default; once something is set today, today's alone count", async () => {
		pi = await Pi.at(V080);
		const third: Role = { name: "third", about: "", model: null };
		await save([auto(good), fast, third], false);
		const then = { roles: [fast, auto(good), third], onByDefault: false };
		assert.deepEqual(await pi.read(), then);
		await pi.change(PLUGIN);
		assert.deepEqual(await pi.read(), then);

		// The switch alone first, which leaves the roles, those on Auto too.
		await pi.edit((edit, _now, ctx) => edit.setOnByDefault({ on: true }, ctx));
		assert.deepEqual(await pi.read(), { ...then, onByDefault: true });
		await pi.edit((edit, _now, ctx) => edit.removeRole({ name: "good" }, ctx));
		await pi.restart();
		const now = { roles: [fast, third], onByDefault: true };
		assert.deepEqual(await pi.read(), now);

		// The old one, put back, has everything as it was. What is changed there stays there.
		await pi.change(V080);
		assert.deepEqual(await pi.read(), then);
		await save([auto(fast)], false);
		await pi.change(PLUGIN);
		assert.deepEqual(await pi.read(), now);
	});

	it("follow the old version put back, until something is set today", async () => {
		pi = await Pi.at(V080);
		await save([good]);
		await pi.change(PLUGIN);
		await pi.change(V080);
		await save([auto(good)], false);
		await pi.change(PLUGIN);
		assert.deepEqual(await pi.read(), { roles: [FIRST_ROLES[0], auto(good)], onByDefault: false });
	});

	it("are the first roles where nobody touched them, and on a Pi that never had the old plugin", async () => {
		const first = { roles: FIRST_ROLES, onByDefault: true };
		pi = await Pi.at(V080);
		await pi.change(PLUGIN);
		assert.deepEqual(await pi.read(), first);
		await pi.server.close(context);
		pi = await Pi.at(PLUGIN);
		assert.deepEqual(await pi.read(), first);
		await save([auto(good)]);
		assert.deepEqual(await pi.read(), { roles: [FIRST_ROLES[0], auto(good)], onByDefault: true });
	});
});

describe("the settings of a project", () => {
	/** The project's own settings of today, once they are there. */
	const own = (workspace: WorkspaceId) => pi.rows(workspace, "here", RolesKind.name, 1);
	const input = { roles: [auto(good), fast], onByDefault: false };

	it("are made anew once with what they had, also below another project, and the old ones stay", async () => {
		pi = await Pi.at(V080);
		await save([fast]);
		const shop = await pi.project("Shop");
		const till = await pi.project("Till", shop);
		const docs = await pi.project("Docs");
		await pi.override(shop, input);
		await pi.override(till, { roles: [], onByDefault: true });
		await pi.change(PLUGIN);
		const [made] = await own(shop);
		assert.equal(made!.name, "Director");
		await own(till);
		assert.deepEqual(await pi.read(shop), input);
		assert.deepEqual(await pi.read(till), { roles: [], onByDefault: true });
		assert.deepEqual(await pi.rows(docs, "here"), []);

		// Changed or removed today, they are not made again.
		await pi.as(async (ctx) => {
			const place = withTicks(await ctx.get(Workspace, { workspace: till }), "move")!;
			await place.removeThing({ thing: (await own(till))[0]!.thing }, ctx);
		});
		await pi.edit((edit, _now, ctx) => edit.setOnByDefault({ on: true }, ctx), shop);
		await pi.restart();
		await pi.server.apply(context);
		await pi.read();
		assert.deepEqual(await pi.rows(till, "here"), []);
		assert.deepEqual(
			(await own(shop)).map(({ thing }) => thing),
			[made!.thing],
		);
		assert.deepEqual(await pi.read(shop), { ...input, onByDefault: true });

		await pi.change(V080);
		assert.deepEqual(await pi.read(shop), input);
		assert.deepEqual(await pi.read(till), { roles: [], onByDefault: true });
	});

	it("give way to those made there under today's name", async () => {
		pi = await Pi.at(V080);
		const shop = await pi.project("Shop");
		await pi.change(PLUGIN);
		const today = { roles: [fast], onByDefault: true };
		await pi.override(shop, today);
		await pi.change(V080);
		await pi.override(shop, input);
		await pi.change(PLUGIN);
		await pi.read();
		assert.deepEqual(await pi.read(shop), today);
		assert.equal((await own(shop)).length, 1);
	});

	it("are made once also where the pass stopped halfway", async () => {
		pi = await Pi.at(V080);
		const places = [await pi.project("One"), await pi.project("Two")];
		for (const place of places) await pi.override(place, input);
		const said = "await store.carry({ place: place.workspace }, ctx);";
		await pi.change(edited("settings-before.ts", said, 'throw new Error("stopped");'));
		const rows = async () => (await Promise.all(places.map((place) => pi.rows(place, "here")))).flat();
		while ((await rows()).length === 0) await new Promise((done) => setTimeout(done, 20));
		const [made] = await rows();
		assert.equal((await rows()).length, 1);
		await pi.change(PLUGIN);
		for (const place of places) await own(place);
		assert.ok((await rows()).some(({ thing }) => thing === made!.thing));
		assert.equal((await rows()).length, 2);
		for (const place of places) assert.deepEqual(await pi.read(place), input);
		// It was tried again and again until the change: those are the only failures.
		const errors = pi.server.errors as unknown[];
		assert.deepEqual(
			errors.splice(0).filter((error) => !inspect(error, { depth: 5 }).includes("Error: stopped")),
			[],
		);
	});

	it("are made at the next start once an archived project is back", async () => {
		pi = await Pi.at(V080);
		const shop = await pi.project("Shop");
		const docs = await pi.project("Docs");
		await pi.override(shop, input);
		await pi.override(docs, input);
		const archive = (archived: boolean) =>
			pi.as(async (ctx) =>
				withTicks(await ctx.get(Workspace, { workspace: PI_WORKSPACE }), "move")!.archiveWorkspace(
					{ workspace: shop, archived },
					ctx,
				),
			);
		await archive(true);
		await pi.change(PLUGIN);
		await own(docs);
		await archive(false);
		assert.deepEqual(await pi.rows(shop, "here"), []);
		await pi.restart();
		await own(shop);
		assert.deepEqual(await pi.read(shop), input);
	});

	it("stay disabled where they were, there and below, and can be enabled again", async () => {
		pi = await Pi.at(V080);
		await save([good]);
		const shop = await pi.project("Shop");
		const till = await pi.project("Till", shop);
		const docs = await pi.project("Docs");
		const guide = await pi.project("Guide", docs);
		const plain = await pi.project("Plain");
		await pi.show(shop, false);
		await pi.override(docs, input);
		await pi.show(guide, false);
		const places = [shop, till, docs, guide, plain];
		const where = async () => Promise.all(places.map((place) => pi.applies(place)));
		const then = [false, false, true, false, true];
		assert.deepEqual(await where(), then);
		await pi.change(PLUGIN);
		while (JSON.stringify(await where()) !== JSON.stringify(then)) await new Promise((done) => setTimeout(done, 20));
		await pi.show(shop, true);
		await pi.restart();
		await pi.read();
		assert.deepEqual(await where(), [true, true, true, false, true]);
	});

	it("leave alone a project made since, also where Director is disabled", async () => {
		pi = await Pi.at(V080);
		await save([good]);
		await pi.override(await pi.project("Shop"), input);
		await pi.change(PLUGIN);
		await pi.restart();
		const docs = await pi.project("Docs");
		await pi.read();
		await pi.show(docs, false);
		await pi.restart();
		await pi.read();
		await pi.restart();
		assert.equal(await pi.applies(docs), false);
	});

	it("carry over for a single session too", async () => {
		pi = await Pi.at(V080);
		const chat = await pi.session("Chat");
		await pi.override(chat, input);
		await pi.change(PLUGIN);
		await own(chat);
		assert.deepEqual(await pi.read(chat), input);
	});

	it("stay enabled in a project that shows nothing else from above", async () => {
		pi = await Pi.at(V080);
		await pi.read();
		const shop = await pi.project("Shop");
		const docs = await pi.project("Docs");
		for (const workspace of [shop, docs])
			await pi.as(async (ctx) =>
				withTicks(await ctx.get(Workspace, { workspace }), "hide")!.setShowsThings({ shown: false }, ctx),
			);
		await pi.show(shop, true);
		const where = async () => [await pi.applies(shop), await pi.applies(docs)];
		assert.deepEqual(await where(), [true, false]);
		await pi.change(PLUGIN);
		while (String(await where()) !== "true,false") await new Promise((done) => setTimeout(done, 20));
	});
});
