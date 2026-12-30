// How roles on Auto are saved and changed, on a real server. What older versions stored: settings-before.test.ts.

import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { describe, it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type NativeWatchable,
	type PiRoamPrincipal,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import type { ModelChoice, ThinkingLevel } from "@earendil-works/pi-roam/v1/harness";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import { makeWorkspace, OneThing, People, Things } from "@earendil-works/pi-roam/v1/server";
import { ids, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import { type Role, RolesKind } from "../contract.ts";
import { PLUGIN } from "./plugin.ts";

const model = (thinking: ThinkingLevel, name = "m"): ModelChoice => ({
	provider: ids.thing("provider", ModelProvider),
	model: ids.model(name),
	thinking,
});
const good: Role = { name: "good", about: "Judgement", model: model("medium") };
const fast: Role = { name: "fast", about: "Small jobs", model: model("low") };
const auto = (role: Role): Role => ({ ...role, auto: true });

type On = { readonly ctx: Ctx<PiRoamPrincipal>; readonly pi: WorkspaceId; readonly thing: never };

/** Runs `work` on a server of its own, on the Director settings of Pi. */
async function on(work: (on: On) => Promise<void>): Promise<void> {
	const server = await testServer({ plugins: [PLUGIN] }, context);
	try {
		await server.host.root(async (ctx) => {
			const pi = await (await ctx.get(Things, {})).pi({}, ctx);
			const { thing } = await ctx.get(OneThing, { kind: ids.kind(RolesKind.name) });
			const settings = await until(thing as NativeWatchable<string>, (id) => id !== "", within("the settings", ctx));
			await work({ ctx, pi, thing: settings as never });
		}, context);
		assert.deepEqual(server.errors, []);
	} finally {
		await server.close(context);
	}
}

const editor = async ({ ctx, pi, thing }: On, workspace = pi, which = thing) =>
	withTicks(await ctx.get(RolesKind.contract, { workspace, thing: which }), "edit")!;

/** The roles, once they are `expected`. */
async function are(roles: unknown, expected: readonly Role[], ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	const text = (value: readonly Role[]) => JSON.stringify(value.map((role) => Object.entries(role).sort()));
	await until(
		roles as NativeWatchable<readonly Role[]>,
		(now) => text(now) === text(expected),
		within(text(expected), ctx),
	);
}

describe("a role on Auto", () => {
	it("keeps its fixed level, a renaming and another model, and is off Auto as soon as it is saved without it", async () => {
		await on(async (at) => {
			const { ctx } = at;
			const edit = await editor(at);
			await edit.saveRole({ was: "good", role: auto(good) }, ctx);
			await edit.saveRole({ was: "fast", role: fast }, ctx);
			await are(edit.roles, [fast, auto(good)], ctx);

			const deep = { ...good, name: "deep", model: model("high", "other") };
			await edit.saveRole({ was: "good", role: auto(deep) }, ctx);
			await are(edit.roles, [fast, auto(deep)], ctx);
			await assert.rejects(edit.saveRole({ was: "deep", role: { ...deep, name: "Fast" } }, ctx), /exists/);
			await are(edit.roles, [fast, auto(deep)], ctx);

			await edit.saveRole({ was: "deep", role: deep }, ctx);
			await are(edit.roles, [fast, deep], ctx);

			// Without a model there is nothing to judge for, and one chosen later starts at its fixed level.
			await edit.saveRole({ was: "deep", role: auto({ ...deep, model: null }) }, ctx);
			await are(edit.roles, [fast, { ...deep, model: null }], ctx);

			// A new role of a removed one's name is not on Auto for it.
			await edit.saveRole({ was: "deep", role: auto(deep) }, ctx);
			await edit.removeRole({ name: "deep" }, ctx);
			await edit.saveRole({ role: deep }, ctx);
			await are(edit.roles, [fast, deep], ctx);
		});
	});

	it("is copied into a place's own settings, which then stand alone", async () => {
		await on(async (at) => {
			const { ctx, pi } = at;
			const { person } = await (await ctx.get(People, {})).owner({}, ctx);
			const input = { folder: ids.folder(tmpdir()) };
			const { workspace } = await makeWorkspace(
				await ctx.get(Things, {}),
				Project,
				{ workspace: pi, name: "Shop", input, by: { kind: "person", person } },
				ctx,
			);
			const make = withTicks(await ctx.get(Workspace, { workspace }), "make")!;
			const { thing } = await make.makeThing(
				{ kind: RolesKind.name, name: "Director", input: { roles: [auto(good), fast] } },
				ctx,
			);
			const own = await editor(at, workspace, thing as never);
			await are(own.roles, [auto(good), fast], ctx);
			const above = await editor(at);
			assert.ok((above.roles as NativeWatchable<readonly Role[]>).value.every((role) => role.auto === undefined));
		});
	});
});
