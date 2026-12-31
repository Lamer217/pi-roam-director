// The Director settings on the server: per thing, its roles and whether new chats start in Director mode.

import { defineFacet, invalid } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { FIRST_ROLES, type FixedRole, fixed, MAX_ROLES, type Role, RolesKind } from "./contract.ts";
import { Imports, serveImport } from "./import-0.9.0.ts";
import { messages } from "./messages.ts";
import { autoOf, DEFAULTS, StoredAuto, StoredRoles, withAuto } from "./stored-settings.ts";

/** For holders from before roles could be on Auto: they see the fixed levels, and a role they save is off Auto. */
const BEFORE_AUTO = {
	state: { roles: (roles: readonly Role[]) => roles.map(fixed) },
	methods: { saveRole: { args: (args: { was?: string; role: FixedRole }) => args } },
};

export default defineFacet((host) => {
	serveImport(host);
	thingServer(host, RolesKind, {
		values: [StoredRoles, StoredAuto],
		implement: ({ thing, self }) => {
			const stored = StoredRoles.at(self, thing);
			const onAuto = StoredAuto.at(self, thing);
			const imports = self.get(Imports, {});
			return {
				roles: () =>
					self.derive([stored.value, onAuto.value], ([{ roles }, on]) => roles.map((role) => withAuto(role, on))),
				onByDefault: () => self.derive([stored.value], ([{ onByDefault }]) => onByDefault),
				setOnByDefault: async ({ on }, ctx) => {
					await imports.add({ thing, parts: ["list"] }, ctx);
					await stored.update((current) => ({ ...current, onByDefault: on }), ctx);
					return null;
				},
				saveRole: async ({ was, role }, ctx) => {
					const name = role.name.trim();
					if (name === "") throw invalid("args", "lamer217.director: a role needs a name");
					const next = { ...fixed(role), name, about: role.about.trim() };
					await imports.add({ thing, parts: ["list", "auto"] }, ctx);
					await stored.update((current) => {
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
					await onAuto.update(
						(current) => [
							...current.filter((each) => each.role !== was && each.role !== name),
							...autoOf({ ...role, name }),
						],
						ctx,
					);
					return null;
				},
				removeRole: async ({ name }, ctx) => {
					await imports.add({ thing, parts: ["list", "auto"] }, ctx);
					await stored.update((current) => {
						current.roles = current.roles.filter((each) => each.name !== name);
						return current;
					}, ctx);
					await onAuto.update((current) => current.filter((each) => each.role !== name), ctx);
					return null;
				},
			};
		},
		making: async ({ thing, input }, ctx) => {
			const roles = input.roles ?? FIRST_ROLES;
			const onByDefault = input.onByDefault ?? DEFAULTS.onByDefault;
			await StoredRoles.start(thing, { roles: roles.map(fixed), onByDefault }, ctx);
			await StoredAuto.start(thing, roles.flatMap(autoOf), ctx);
		},
		accepts: { 1: BEFORE_AUTO, 2: BEFORE_AUTO },
	});
});
