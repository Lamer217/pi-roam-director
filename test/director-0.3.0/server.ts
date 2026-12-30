// Test only: the Director settings as version 0.3.0 stored them, under the name the plugin had then, to write data that
// the plugin now has to open.

import {
	arr,
	bool,
	defineFacet,
	editor,
	method,
	nul,
	obj,
	opt,
	plugin,
	str,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { thingServer } from "@earendil-works/pi-roam/v1/server";

const director = plugin("roam.director");
const messages = director.messages({ en: { read: "Read", use: "Use", edit: "Edit" } });

const RoleName = str({ min: 1, max: 40 });
const Role = obj({ name: RoleName, about: str({ max: 400 }), model: union([ModelChoice, nul()]) });
const Roles = arr(Role, { max: 20 });

const RolesKindV1 = director.thing("roles", {
	version: 1,
	make: { atLeast: editor, for: "people" },
	override: true,
	state: { roles: Roles },
	methods: {
		saveRole: method(obj({ was: opt(RoleName), role: Role })),
		removeRole: method(obj({ name: RoleName })),
	},
	ticks: {
		read: { label: messages.message("read"), gives: ["roles"], atLeast: viewer },
		use: { label: messages.message("use"), for: "agents", gives: ["read"], atLeast: viewer },
		edit: {
			label: messages.message("edit"),
			for: "people",
			gives: ["read", "saveRole", "removeRole"],
			atLeast: editor,
		},
	},
	input: obj({ roles: opt(Roles) }),
	seed: { name: "Director", input: {} },
});

const RolesKind = RolesKindV1.evolve(
	(e) =>
		e
			.addState("onByDefault", bool())
			.addMethod("setOnByDefault", obj({ on: bool() }), nul())
			.changeTick("read", { gives: ["roles", "onByDefault"] })
			.changeTick("edit", { gives: ["read", "saveRole", "removeRole", "setOnByDefault"] }),
	{ input: obj({ roles: opt(Roles), onByDefault: opt(bool()) }) },
);

const StoredRoles = director.thingValue(RolesKind, "list", {
	version: 2,
	schema: obj({ roles: Roles, onByDefault: bool() }),
	empty: { roles: [], onByDefault: true },
	migrate: (old) => ({ ...(old as { roles: [] }), onByDefault: true }),
});

export default defineFacet((host) => {
	thingServer(host, RolesKind, {
		values: [StoredRoles],
		implement: ({ thing, self }) => {
			const stored = StoredRoles.at(self, thing);
			return {
				roles: () => self.derive([stored.value], ([{ roles }]) => roles),
				onByDefault: () => self.derive([stored.value], ([{ onByDefault }]) => onByDefault),
				saveRole: async ({ role }, ctx) =>
					stored.update((current) => ({ ...current, roles: [...current.roles, role] }), ctx),
				removeRole: async ({ name }, ctx) =>
					stored.update(
						(current) => ({ ...current, roles: current.roles.filter((each) => each.name !== name) }),
						ctx,
					),
				setOnByDefault: async ({ on }, ctx) => stored.update((current) => ({ ...current, onByDefault: on }), ctx),
			};
		},
		accepts: { 1: {} },
	});
});
