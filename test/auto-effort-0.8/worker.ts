// A stand-in for Auto effort 0.8: its contract (api/) as other plugins found it then, under its old name. A Director
// that looks for today's name must never reach it, so every call fails.

import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { AutoWork } from "./api/contract.worker.ts";

const never = async () => {
	throw new Error("roam.auto-effort was asked");
};

export default defineFacet((host) => {
	host.serve(AutoWork, { compose: (table) => table[0]?.value });
	contribute(host, "roam.auto-effort.session", (scope) => {
		scope.contribute(AutoWork, { judge: never, start: never, prepare: never, send: never, status: never });
	});
});
