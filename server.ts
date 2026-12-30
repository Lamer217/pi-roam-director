// The Director settings on the server: per thing, its roles and whether new chats start in Director mode.

import { defineFacet, invalid, nul, union } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { FIRST_ROLES, fixed, MAX_ROLES, RolesKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { directorPlugin } from "./plugin.ts";
import { SettingsBefore, serveSettingsBefore } from "./settings-before.ts";
import { AutoValues, autoOf, DEFAULTS, ListValues, withAuto } from "./stored-settings.ts";

/**
 * Both are `null` in the settings of the whole Pi until something is set there: what was set before the plugin was
 * renamed counts until then (settings-before.ts), else `DEFAULTS`. The settings of another place have theirs from the
 * start.
 */
const StoredRoles = directorPlugin.thingValue(RolesKind, "list", {
	version: 1,
	schema: union([ListValues, nul()]),
	empty: null,
});
const StoredAuto = directorPlugin.thingValue(RolesKind, "auto", {
	version: 1,
	// No limit, as those of roles removed in between may stay in it.
	schema: union([AutoValues, nul()]),
	empty: null,
});

export default defineFacet((host) => {
	serveSettingsBefore(host);
	thingServer(host, RolesKind, {
		values: [StoredRoles, StoredAuto],
		implement: ({ thing, self }) => {
			const stored = StoredRoles.at(self, thing);
			const onAuto = StoredAuto.at(self, thing);
			const before = self.get(SettingsBefore, {}).whole;
			const list = self.derive([stored.value, before], ([now, then]) => now ?? then?.list ?? DEFAULTS);
			const auto = self.derive([onAuto.value, before], ([now, then]) => now ?? then?.auto ?? []);
			type Ctx = Parameters<typeof stored.update>[1];
			const changeAuto = (change: (current: AutoValues) => AutoValues, ctx: Ctx) =>
				onAuto.update((current) => change(current ?? structuredClone(before.value?.auto ?? [])), ctx);
			/** Changes the list, the first time from what was before the rename; the roles on Auto then are kept first. */
			const changeList = async (change: (current: ListValues) => ListValues, ctx: Ctx) => {
				if (onAuto.value.value === null) await changeAuto((current) => current, ctx);
				await stored.update((current) => change(current ?? structuredClone(before.value?.list ?? DEFAULTS)), ctx);
			};
			return {
				roles: () => self.derive([list, auto], ([{ roles }, on]) => roles.map((role) => withAuto(role, on))),
				onByDefault: () => self.derive([list], ([{ onByDefault }]) => onByDefault),
				setOnByDefault: async ({ on }, ctx) => {
					await changeList((current) => ({ ...current, onByDefault: on }), ctx);
					return null;
				},
				saveRole: async ({ was, role }, ctx) => {
					const name = role.name.trim();
					if (name === "") throw invalid("args", "lamer217.director: a role needs a name");
					const next = { ...fixed(role), name, about: role.about.trim() };
					await changeList((current) => {
						const at = was === undefined ? -1 : current.roles.findIndex((each) => each.name === was);
						if (was !== undefined && at === -1)
							throw invalid("args", `lamer217.director: no role ${was}`, {
								message: messages.message("roleMissing", was),
							});
						// Names that differ only in case would confuse the director.
						if (
							current.roles.some((each, index) => index !== at && each.name.toLowerCase() === name.toLowerCase())
						)
							throw invalid("args", `lamer217.director: role ${name} exists`, {
								message: messages.message("nameTaken", name),
							});
						if (at === -1 && current.roles.length >= MAX_ROLES)
							throw invalid("args", "lamer217.director: too many roles", {
								message: messages.message("tooManyRoles"),
							});
						if (at === -1) current.roles.push(next);
						else current.roles[at] = next;
						return current;
					}, ctx);
					// Second, as the list may refuse the role: in between it is at its fixed level.
					await changeAuto(
						(current) => [
							...current.filter((each) => each.role !== was && each.role !== name),
							...autoOf({ ...role, name }),
						],
						ctx,
					);
					return null;
				},
				removeRole: async ({ name }, ctx) => {
					await changeList((current) => {
						current.roles = current.roles.filter((each) => each.name !== name);
						return current;
					}, ctx);
					await changeAuto((current) => current.filter((each) => each.role !== name), ctx);
					return null;
				},
			};
		},
		making: async ({ thing, input, by }, ctx) => {
			// Pi's own, seeded: nobody set anything yet.
			if (by.kind === "plugin" && by.plugin === directorPlugin.name) return;
			const roles = input.roles ?? FIRST_ROLES;
			await StoredRoles.start(
				thing,
				{ roles: roles.map(fixed), onByDefault: input.onByDefault ?? DEFAULTS.onByDefault },
				ctx,
			);
			await StoredAuto.start(thing, roles.flatMap(autoOf), ctx);
		},
	});
});
