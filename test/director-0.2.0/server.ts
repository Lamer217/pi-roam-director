// Test only: the Director settings as version 0.2.0 stored them, under the name the plugin had then, to write data that
// the plugin now has to open.

import {
	arr,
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

const RolesKind = director.thing("roles", {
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

const StoredRoles = director.thingValue(RolesKind, "list", {
	version: 1,
	schema: obj({ roles: Roles }),
	empty: { roles: [] },
});

export default defineFacet((host) => {
	thingServer(host, RolesKind, {
		values: [StoredRoles],
		implement: ({ thing, self }) => {
			const stored = StoredRoles.at(self, thing);
			return {
				roles: () => self.derive([stored.value], ([{ roles }]) => roles),
				saveRole: async ({ role }, ctx) => stored.update((current) => ({ roles: [...current.roles, role] }), ctx),
				removeRole: async ({ name }, ctx) =>
					stored.update((current) => ({ roles: current.roles.filter((each) => each.name !== name) }), ctx),
			};
		},
	});
});
