// Test only: what Director knows of the Agent Reach plugin, under its names: a kind whose switches are all off until a
// person turns one on, its tools' namespace and the shape of their answer.

import { admin, bool, method, obj, plugin, viewer } from "@earendil-works/pi-roam/v1";
import { AgentTools, MANAGE, messages, switchSchemas } from "@earendil-works/pi-roam/v1/harness";

export const agentReachPlugin = plugin("agent-reach");

export const SWITCHES = ["x_search", "linkedin_company"] as const;
const { Tool, Disabled } = switchSchemas(SWITCHES);

export const Accounts = agentReachPlugin.thing("accounts", {
	implements: AgentTools,
	version: 1,
	make: { atLeast: admin, for: "people" },
	override: true,
	state: { disabled: Disabled },
	methods: { switchTool: method(obj({ tool: Tool, on: bool() }), Disabled) },
	ticks: {
		read: { label: messages.message("tickSwitchesRead"), gives: ["disabled"], atLeast: viewer },
		use: { label: messages.message("tickSwitchesUse"), for: "agents", gives: ["read"], atLeast: viewer },
		edit: {
			label: messages.message("tickSwitchesEdit"),
			for: "people",
			gives: ["read", "switchTool"],
			atLeast: admin,
		},
	},
	input: obj({ disabled: Disabled }),
	seed: { name: "Accounts", input: { disabled: [...SWITCHES, MANAGE] } },
});

/** The environment value naming the socket the tools ask, which a test listens on in a folder of its own. */
export const SOCKET_ENV = "DIRECTOR_TEST_ACCOUNTS_SOCKET";
