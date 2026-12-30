// Its picker offered `auto` to the forms that ask for it, which this says as well.

import { defineFacet } from "@earendil-works/pi-roam/v1";
import { EffortDrafts } from "./api/contract.web.ts";

export default defineFacet((host, self) => {
	host.serve(EffortDrafts, { compose: (table) => table[0]?.value });
	self.contribute(EffortDrafts, true);
});
