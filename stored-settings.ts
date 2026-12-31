// How the settings are stored: two values for each settings thing, the roles at their fixed levels with the default for
// new chats, and beside them the roles on Auto. Names, versions and schemas are those of 0.8.0, which reads and writes the
// same two: a change here is a new version, which 0.8.0 can't open.

import { arr, bool, obj, type Static } from "@earendil-works/pi-roam/v1";
import { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { before } from "./before-rename.ts";
import { FIRST_ROLES, type FixedRole, FixedRoles, fixed, type Role, RoleName, RolesKind } from "./contract.ts";

export const ListValues = obj({ roles: FixedRoles, onByDefault: bool() });
export type ListValues = Static<typeof ListValues>;

/** What nobody changed. */
export const DEFAULTS: ListValues = { roles: FIRST_ROLES.map(fixed), onByDefault: true };

export const StoredRoles = before.thingValue(RolesKind, "list", {
	version: 2,
	schema: ListValues,
	empty: DEFAULTS,
	// Version 1 (0.2) stored the roles alone.
	migrate: (old) => ({ ...(old as { roles: FixedRole[] }), onByDefault: true }),
});

/**
 * The roles on Auto, each with the model it was put on Auto with. Beside the list and not in it, as 0.3 reads the list
 * too: a role whose model or level it changed no longer matches here, and stays at the level chosen there.
 */
export const AutoValues = arr(obj({ role: RoleName, model: ModelChoice }));
export type AutoValues = Static<typeof AutoValues>;

export const StoredAuto = before.thingValue(RolesKind, "auto", {
	version: 1,
	// No limit, as roles 0.3 removed or renamed stay in it.
	schema: AutoValues,
	empty: [],
});

export const autoOf = ({ name, model, auto }: Role): AutoValues =>
	auto === true && model !== null ? [{ role: name, model }] : [];

export function withAuto(role: FixedRole, onAuto: AutoValues): Role {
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
