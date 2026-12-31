// The settings as the plugin stored them before it was renamed (before-rename.ts): for each settings thing the values
// `list` and `auto`, which Pi keeps in a document of an object, both named after the value. The things' kind is no longer
// there, so the documents are read by those names, by the things' ids. Nothing of them is changed or removed.
//
// What the whole Pi's settings had counts while nothing is set in today's (`SettingsBefore`). The settings of a project
// or another place were a thing of their own there: the pass below makes one of today's for each, with the same values,
// once, and disables Director where it was disabled. An archived place gets its own at the first start of Pi after it
// is back.

import {
	arr,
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
	type Static,
	str,
	ThingId,
	ThingsList,
	union,
	until,
	type Watchable,
	Workspace,
	WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { callerKey, makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import { before } from "./before-rename.ts";
import { type FixedRole, RolesKind } from "./contract.ts";
import { directorPlugin } from "./plugin.ts";
import { AutoValues, DEFAULTS, ListValues, withAuto } from "./stored-settings.ts";

/** The settings things' kind up to 0.8, which no plugin registers now. */
const KIND = before.id("roles") as KindName;

const StoredList = before.document("list", {
	version: 2,
	schema: obj({ value: ListValues }),
	keyed: true,
	persist: true,
	initial: () => ({ value: DEFAULTS }),
	// Version 1 (0.2) had the roles alone.
	migrate: (old) => ({ value: { ...(old.value as { roles: FixedRole[] }), onByDefault: true } }),
	checkpointWhen: () => true,
});

/** Since 0.4: the settings of an older version have none. */
const StoredAuto = before.document("auto", {
	version: 1,
	schema: obj({ value: AutoValues }),
	keyed: true,
	persist: true,
	initial: () => ({ value: [] }),
	checkpointWhen: () => true,
});

/** What one settings thing had. */
const Then = obj({ list: ListValues, auto: AutoValues });
export type Then = Static<typeof Then>;

const ListBefore = before.local("list", {
	version: 1,
	params: {},
	members: { of: method(obj({ thing: ThingId }), ListValues), things: method(obj({}), arr(ThingId)) },
});
const AutoBefore = before.local("auto", {
	version: 1,
	params: {},
	members: { of: method(obj({ thing: ThingId }), AutoValues) },
});

/** The places whose settings were carried over: what is changed or removed there today stays so. */
const Carried = directorPlugin.table("carried", { version: 1, columns: { place: str<WorkspaceId>() }, key: ["place"] });

export const SettingsBefore = directorPlugin.local("before", {
	version: 1,
	params: {},
	members: {
		/** What the settings of the whole Pi had; `null` where nobody changed them. */
		whole: union([Then, nul()]),
		/** What the settings thing `thing` had. */
		of: method(obj({ thing: ThingId }), Then),
		/** Which of `places` were carried over. */
		carried: method(obj({ places: arr(WorkspaceId) }), obj({ done: arr(WorkspaceId) })),
		carry: method(obj({ place: WorkspaceId })),
	},
});

export function serveSettingsBefore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(ListBefore, (_params, self) => {
		const values = self.document(StoredList);
		return {
			// Pi stores nothing for settings nobody changed: they were `initial`.
			of: async ({ thing }, ctx) => (await values.get(thing, ctx))?.value ?? DEFAULTS,
			things: async (_args, ctx) => {
				const things: ThingId[] = [];
				for await (const thing of values.keys(ctx)) things.push(thing as ThingId);
				return things;
			},
		};
	});
	host.serve(AutoBefore, (_params, self) => {
		const values = self.document(StoredAuto);
		return { of: async ({ thing }, ctx) => (await values.get(thing, ctx))?.value ?? [] };
	});
	host.serve(SettingsBefore, (_params, self) => {
		const lists = self.get(ListBefore, {});
		const autos = self.get(AutoBefore, {});
		const things = self.get(Things, {});
		const carried = self.table(Carried);
		const whole = self.writable<Then | null>(null);
		const of = async (thing: ThingId, ctx: Context): Promise<Then> => ({
			list: await lists.of({ thing }, ctx),
			auto: await autos.of({ thing }, ctx),
		});
		self.open(
			async (ctx) => {
				const workspace = await things.pi({}, ctx);
				for (const thing of await lists.things({}, ctx)) {
					// Only what lives in Pi itself is there: a place's own shows at that place and below.
					const inPi = { workspace, thing, callerKey: callerKey({ kind: "server" }) };
					if ((await things.answerOf(inPi, ctx)) !== null) whole.set(await of(thing, ctx));
				}
			},
			() => {},
		);
		return {
			whole: self.derive([whole], ([now]) => now),
			of: ({ thing }, ctx) => of(thing, ctx),
			carried: ({ places }, ctx) =>
				self.tx(async (tx) => {
					const rows = await Promise.all(places.map((place) => tx.get(carried, { place })));
					return { done: rows.flatMap((row) => (row === undefined ? [] : [row.place])) };
				}, ctx),
			carry: ({ place }, ctx) =>
				self.tx(async (tx) => {
					tx.put(carried, { place });
					return null;
				}, ctx),
		};
	});
	contribute(host, directorPlugin.id("carry-over"), (self) => {
		// Once at the start; a pass that throws runs again after a while, and one cut short goes on at the next start.
		self.onLive((ctx) => carryOverPlaces(ctx));
	});
}

/** Goes through the places from Pi down, as what one disables is disabled below it too. */
async function carryOverPlaces(ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	// Every Pi that had the plugin under its old name has the settings of then.
	if ((await rowsAt(PI_WORKSPACE, KIND, ctx)).length === 0) return;
	// Pi makes today's own once their kind is there.
	const { list } = await ctx.get(ThingsList, { workspace: PI_WORKSPACE, kind: RolesKind.name, from: "here" });
	await until(list, ({ rows }) => rows.length > 0, ctx);
	const store = await ctx.get(SettingsBefore, {});
	const pi = await (await ctx.get(Things, {})).pi({}, ctx);
	// Later on, a place not written down is one made since or one that was archived.
	const first = (await store.carried({ places: [pi] }, ctx)).done.length === 0;
	const below = async (workspace: WorkspaceId): Promise<void> => {
		const { children } = await ctx.get(Workspace, { workspace });
		const places = (await once(children, ctx)).rows;
		const { done } = await store.carried({ places: places.map((each) => each.workspace) }, ctx);
		for (const place of places) {
			if (!done.includes(place.workspace)) {
				await carryOverPlace(place.workspace, first, store, ctx);
				await store.carry({ place: place.workspace }, ctx);
			}
			if (!place.leaf) await below(place.workspace);
		}
	};
	await below(PI_WORKSPACE);
	await store.carry({ place: pi }, ctx);
}

async function carryOverPlace(
	workspace: WorkspaceId,
	first: boolean,
	store: Reference<typeof SettingsBefore>,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<void> {
	const then = await rowsAt(workspace, KIND, ctx);
	let now = await rowsAt(workspace, RolesKind.name, ctx);
	const own = then.find(({ from }) => from === null);
	// Settings someone made there under today's name count instead.
	if (own !== undefined && !now.some(({ from }) => from === null)) {
		const { list, auto } = await store.of({ thing: own.thing }, ctx);
		const input = { roles: list.roles.map((role) => withAuto(role, auto)), onByDefault: list.onByDefault };
		// By a key of the old one's: made once, also when this stops before the place is written down.
		const args = { workspace, name: own.name, input, by: { kind: "manual" }, key: `before/${own.thing}` } as const;
		await makeThing(await ctx.get(Things, {}), RolesKind, args, ctx);
		now = await rowsAt(workspace, RolesKind.name, ctx);
	}
	const applied = then.findLast(({ hidden }) => !hidden);
	const applies = now.findLast(({ hidden }) => !hidden);
	const show = async (row: Row, shown: boolean) => {
		const place = withTicks(await ctx.get(Workspace, { workspace }), "hide")!;
		await place.hideThing({ thing: row.thing, shown }, ctx);
	};
	if (applied === undefined && applies !== undefined && then.length > 0) await show(applies, false);
	// In a place made since, today's are disabled because someone did that today.
	if (first && applied !== undefined && applies === undefined) {
		const same = now.find(({ from }) => from === applied.from);
		if (same !== undefined) await show(same, true);
	}
}

/** The settings things of `kind` that live in `workspace` (`from`: `null`) or come down to it, the nearest last. */
async function rowsAt(workspace: WorkspaceId, kind: KindName, ctx: Ctx<PiRoamPrincipal>) {
	return (await once((await ctx.get(ThingsList, { workspace, kind, from: "" })).list, ctx)).rows;
}
type Row = Awaited<ReturnType<typeof rowsAt>>[number];

/** What `list` says now: it is sent only while it is followed. */
async function once<T>(list: Watchable<T>, ctx: Context): Promise<T> {
	const followed = await list.watch(ctx);
	await followed.stop();
	return followed.value;
}
