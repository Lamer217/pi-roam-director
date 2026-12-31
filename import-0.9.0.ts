// Version 0.9.0 kept its settings under the plugin's new name, as things of a kind of their own. What was set there comes
// to today's settings (`RolesKind`) once: for the whole Pi, and for each place that isn't archived then. The things of
// 0.9.0 are only read. An install that never had it has none, and nothing happens.

import {
	arr,
	bool,
	type Context,
	type Ctx,
	contribute,
	type FacetHost,
	type KindName,
	method,
	nul,
	obj,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	type Reference,
	str,
	ThingId,
	ThingsList,
	union,
	until,
	type Watchable,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { makeThing, Things, thingIdFor } from "@earendil-works/pi-roam/v1/server";
import { fixed, type Role, RolesKind } from "./contract.ts";
import { directorPlugin } from "./plugin.ts";
import { AutoValues, autoOf, ListValues, StoredAuto, StoredRoles, withAuto } from "./stored-settings.ts";

/** The settings things' kind of 0.9.0, which no plugin registers now. */
const KIND = directorPlugin.id("roles") as KindName;

/** Its two values, which Pi keeps in a document of an object, both named after the value. `null`: never set. */
const List = directorPlugin.document("list", {
	version: 1,
	schema: obj({ value: union([ListValues, nul()]) }),
	keyed: true,
	persist: true,
	initial: () => ({ value: null }),
	checkpointWhen: () => true,
});
const Auto = directorPlugin.document("auto", {
	version: 1,
	schema: obj({ value: union([AutoValues, nul()]) }),
	keyed: true,
	persist: true,
	initial: () => ({ value: null }),
	checkpointWhen: () => true,
});
const ListOwner = directorPlugin.local("list", {
	version: 1,
	params: {},
	members: { of: method(obj({ thing: ThingId }), union([ListValues, nul()])) },
});
const AutoOwner = directorPlugin.local("auto", {
	version: 1,
	params: {},
	members: { of: method(obj({ thing: ThingId }), union([AutoValues, nul()])) },
});

/**
 * `into`: begun on settings that were there before. `places`, of the whole Pi's settings alone: every place was gone
 * through, so nothing is imported any more.
 */
const Part = str<"list" | "auto" | "into" | "places">();

/**
 * What nothing is imported for any more: by the thing of 0.9.0, what was imported from it; by a thing of today's, the
 * values people changed. Each edit is written down here before it is made (server.ts), so an import cut short after it
 * wrote a value, and before that was written down, leaves a later edit alone when it goes on.
 */
const Imported = directorPlugin.table("imported", {
	version: 1,
	columns: { thing: ThingId, part: Part },
	key: ["thing", "part"],
});
export const Imports = directorPlugin.local("imports", {
	version: 1,
	params: {},
	members: {
		has: method(obj({ thing: ThingId, part: Part }), bool()),
		add: method(obj({ thing: ThingId, parts: arr(Part) })),
	},
});

export function serveImport(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(ListOwner, (_params, self) => {
		const values = self.document(List);
		return { of: async ({ thing }, ctx) => (await values.get(thing, ctx))?.value ?? null };
	});
	host.serve(AutoOwner, (_params, self) => {
		const values = self.document(Auto);
		return { of: async ({ thing }, ctx) => (await values.get(thing, ctx))?.value ?? null };
	});
	host.serve(Imports, (_params, self) => {
		const imported = self.table(Imported);
		return {
			has: (key, ctx) => self.tx(async (tx) => (await tx.get(imported, key)) !== undefined, ctx),
			add: ({ thing, parts }, ctx) =>
				self.tx(async (tx) => {
					for (const part of parts) tx.put(imported, { thing, part });
					return null;
				}, ctx),
		};
	});
	contribute(host, directorPlugin.id("import"), (self) => {
		// Once at the start; a pass that throws runs again after a while, and one cut short goes on at the next start.
		self.onLive((ctx) => importSettings(ctx));
	});
}

type Settings = { readonly workspace: WorkspaceId; readonly thing: ThingId };

async function importSettings(ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	// Every Pi that had 0.9.0 has the settings it made for the whole Pi: nobody can remove those.
	const source = await ownAt(PI_WORKSPACE, KIND, ctx);
	if (source === undefined) return;
	const imports = await ctx.get(Imports, {});
	if (await imports.has({ thing: source, part: "places" }, ctx)) return;
	// Pi makes today's once their kind is there.
	const { list } = await ctx.get(ThingsList, { workspace: PI_WORKSPACE, kind: RolesKind.name, from: "here" });
	const [row] = (await until(list, ({ rows }) => rows.length > 0, ctx)).rows;
	const pi = await (await ctx.get(Things, {})).pi({}, ctx);
	/** Imports what `workspace` has, `above` being today's settings over it, and then what the places below have. */
	const at = async (workspace: WorkspaceId, above: Settings, leaf: boolean): Promise<void> => {
		const here = await importAt(workspace, above, pi, imports, ctx);
		if (leaf) return;
		const { children } = await ctx.get(Workspace, { workspace });
		for (const place of (await once(children, ctx)).rows) await at(place.workspace, here, place.leaf);
	};
	await at(PI_WORKSPACE, { workspace: PI_WORKSPACE, thing: row!.thing }, false);
	await imports.add({ thing: source, parts: ["places"] }, ctx);
}

/** Imports what 0.9.0 has at `workspace` itself, and answers which of today's settings are the nearest there. */
async function importAt(
	workspace: WorkspaceId,
	above: Settings,
	pi: WorkspaceId,
	imports: Reference<typeof Imports>,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<Settings> {
	const own = await ownAt(workspace, RolesKind.name, ctx);
	const nearest = own === undefined ? above : { workspace, thing: own };
	const source = await ownAt(workspace, KIND, ctx);
	if (source === undefined) return nearest;
	const list = await (await ctx.get(ListOwner, {})).of({ thing: source }, ctx);
	const auto = await (await ctx.get(AutoOwner, {})).of({ thing: source }, ctx);
	const key = `0.9.0/${source}`;
	const made = thingIdFor(pi, RolesKind, key);

	if (own === undefined || own === made) {
		// Imported already, wholly or in part, and there no longer: removed today.
		const begun = async (part: "list" | "into") => imports.has({ thing: source, part }, ctx);
		if (own === undefined && ((await begun("into")) || (await begun("list")))) return above;
		if (own === undefined) {
			const then = await valuesOf(above, ctx);
			const { roles, onByDefault } = list ?? then.list;
			const input = { roles: roles.map((role) => withAuto(role, auto ?? then.auto)), onByDefault };
			const args = { workspace, name: "Director", input, by: { kind: "manual" }, key } as const;
			await makeThing(await ctx.get(Things, {}), RolesKind, args, ctx);
		}
		// One made for them has everything from its start: nothing is written to it later.
		await imports.add({ thing: source, parts: ["list", "auto"] }, ctx);
		return { workspace, thing: made };
	}

	const thing = own as typeof made;
	const open = async (part: "list" | "auto") =>
		!(await imports.has({ thing: source, part }, ctx)) && !(await imports.has({ thing, part }, ctx));
	await imports.add({ thing: source, parts: ["into"] }, ctx);
	if (list !== null && (await open("list"))) await StoredRoles.start(thing, list, ctx);
	await imports.add({ thing: source, parts: ["list"] }, ctx);
	if (auto !== null && (await open("auto"))) await StoredAuto.start(thing, auto, ctx);
	await imports.add({ thing: source, parts: ["auto"] }, ctx);
	return nearest;
}

/** What today's settings `at` say, as they are stored. */
async function valuesOf({ workspace, thing }: Settings, ctx: Ctx<PiRoamPrincipal>) {
	const settings = withTicks(await ctx.get(RolesKind.contract, { workspace, thing: thing as never }), "read")!;
	const roles: readonly Role[] = await once(settings.roles, ctx);
	const onByDefault = await once(settings.onByDefault, ctx);
	return { list: { roles: roles.map(fixed), onByDefault }, auto: roles.flatMap(autoOf) };
}

/** The settings thing of `kind` that lives at `workspace` itself. */
async function ownAt(workspace: WorkspaceId, kind: KindName, ctx: Ctx<PiRoamPrincipal>): Promise<ThingId | undefined> {
	const { list } = await ctx.get(ThingsList, { workspace, kind, from: "here" });
	return (await once(list, ctx)).rows[0]?.thing;
}

/** What `value` says now: it is sent only while it is followed. */
async function once<T>(value: Watchable<T>, ctx: Context): Promise<T> {
	const followed = await value.watch(ctx);
	await followed.stop();
	return followed.value;
}
