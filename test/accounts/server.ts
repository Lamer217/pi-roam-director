import { defineFacet } from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { Accounts, agentReachPlugin, SWITCHES } from "./contract.ts";

const Switches = agentReachPlugin.thingValue(Accounts, "switches", switchesValue(SWITCHES));

export default defineFacet((host) => serveToolSwitches(host, Accounts, SWITCHES, Switches));
