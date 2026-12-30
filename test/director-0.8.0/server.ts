// The Director settings on the server: per thing, its roles and whether new chats start in Director mode.

import { arr, bool, defineFacet, invalid, obj, type Static } from "@earendil-works/pi-roam/v1";
import { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import {
	FIRST_ROLES,
	type FixedRole,
	FixedRoles,
	fixed,
	MAX_ROLES,
	type Role,
	RoleName,
	RolesKind,
} from "./contract.ts";
import { messages } from "./messages.ts";
import { directorPlugin } from "./plugin.ts";

const StoredRoles = directorPlugin.thingValue(RolesKind, "list", {
	version: 2,
	schema: obj({ roles: FixedRoles, onByDefault: bool() }),
	empty: { roles: [...FIRST_ROLES], onByDefault: true },
	// Version 1 stored the roles alone.
	migrate: (old) => ({ ...(old as { roles: FixedRole[] }), onByDefault: true }),
});

const OnAuto = obj({ role: RoleName, model: ModelChoice });
type OnAuto = Static<typeof OnAuto>;
type SaveBeforeAuto = { was?: string; role: FixedRole };

/**
 * The roles on Auto, each with the model it was put on Auto with. Beside the list and not in it: Pi Roam refuses a list
 * newer than the code, so version 0.3.0 put back would lose every role. It reads its list as before and never sees this.
 * A role whose model or level it changed no longer matches here, and stays at the level chosen there.
 */
const StoredAuto = directorPlugin.thingValue(RolesKind, "auto", {
	version: 1,
	// No limit, as roles version 0.3.0 removed or renamed stay in it.
	schema: arr(OnAuto),
	empty: [],
});

const autoOf = ({ name, model, auto }: Role): OnAuto[] =>
	auto === true && model !== null ? [{ role: name, model }] : [];

function withAuto(role: FixedRole, onAuto: readonly OnAuto[]): Role {
	const { name, model } = role;
	const on = onAuto.some(
		(each) =>
			each.role === name &&
			each.model.provider === model?.provider &&
			each.model.model === model.model &&
			each.model.thinking === model.thinking,
	);
	return on ? { ...role, auto: true } : role;
}

/** For holders from before roles could be on Auto: they see the fixed levels, and a role they save is off Auto. */
const BEFORE_AUTO = {
	state: { roles: (roles: readonly Role[]) => roles.map(fixed) },
	methods: { saveRole: { args: (args: SaveBeforeAuto) => args } },
};

export default defineFacet((host) => {
	thingServer(host, RolesKind, {
		values: [StoredRoles, StoredAuto],
		implement: ({ thing, self }) => {
			const stored = StoredRoles.at(self, thing);
			const onAuto = StoredAuto.at(self, thing);
			return {
				roles: () =>
					self.derive([stored.value, onAuto.value], ([{ roles }, auto]) =>
						roles.map((role) => withAuto(role, auto)),
					),
				onByDefault: () => self.derive([stored.value], ([{ onByDefault }]) => onByDefault),
				setOnByDefault: async ({ on }, ctx) => {
					await stored.update((current) => ({ ...current, onByDefault: on }), ctx);
					return null;
				},
				saveRole: async ({ was, role }, ctx) => {
					const name = role.name.trim();
					if (name === "") throw invalid("args", "director: a role needs a name");
					const next = { ...fixed(role), name, about: role.about.trim() };
					await stored.update((current) => {
						const at = was === undefined ? -1 : current.roles.findIndex((each) => each.name === was);
						if (was !== undefined && at === -1)
							throw invalid("args", `director: no role ${was}`, {
								message: messages.message("roleMissing", was),
							});
						// Names that differ only in case would confuse the director.
						if (
							current.roles.some((each, index) => index !== at && each.name.toLowerCase() === name.toLowerCase())
						)
							throw invalid("args", `director: role ${name} exists`, {
								message: messages.message("nameTaken", name),
							});
						if (at === -1 && current.roles.length >= MAX_ROLES)
							throw invalid("args", "director: too many roles", { message: messages.message("tooManyRoles") });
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
			await StoredRoles.start(thing, { roles: roles.map(fixed), onByDefault: input.onByDefault ?? true }, ctx);
			await StoredAuto.start(thing, roles.flatMap(autoOf), ctx);
		},
		accepts: { 1: BEFORE_AUTO, 2: BEFORE_AUTO },
	});
});
