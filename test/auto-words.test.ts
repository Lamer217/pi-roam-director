// What Director says of Auto effort, to Pi and to people, and its copy of that plugin's contract. Pure: no session.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import type { Role } from "../contract.ts";
import { messages } from "../messages.ts";
import { instructions } from "../workers.ts";
import { AUTO_SOURCE } from "./plugin.ts";

it("the director's prompt marks the roles on Auto, and says what the judge reads only while there is one", () => {
	const model = { provider: ids.thing("p", ModelProvider), model: ids.model("m"), thinking: "low" } as const;
	const good: Role = { name: "good", about: "Judgement", model };
	const fast: Role = { name: "fast", about: "Small jobs", model };
	const on = instructions([{ ...good, auto: true }, fast], new Set());
	assert.match(on, /^- good: Judgement \(Auto effort\)$/m);
	assert.match(on, /^- fast: Small jobs$/m);
	assert.match(on, /a judge that reads only your brief/);
	assert.doesNotMatch(instructions([good, fast], new Set()), /Auto/);
});

it("the settings name auto and the levels in lower case, as the thinking menu does", () => {
	const t = messages;
	assert.equal(t("auto"), "auto");
	for (const level of ["high", "xhigh", "max"]) {
		assert.equal(t("autoUnavailable", level), `${level} · auto unavailable`);
		assert.equal(t("autoOff", level), `${level} (auto is off)`);
	}
});

it("the copy of Auto effort's contract is its own, word for word", async () => {
	// Its source where it is here, else that of its version 0.9.0.
	const source = AUTO_SOURCE ?? fileURLToPath(new URL("./auto-effort-0.9/", import.meta.url));
	for (const file of ["contract.worker.ts", "contract.web.ts", "effort.ts"])
		assert.equal(
			await readFile(fileURLToPath(new URL(`../auto-effort/${file}`, import.meta.url)), "utf8"),
			await readFile(join(source, "api", file), "utf8"),
			`auto-effort/${file}: copy api/ of Auto effort again`,
		);
});
