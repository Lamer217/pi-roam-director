// Director mode in the composer: the button beside Send, and in a session the line under it while the mode is on.
// On the start screen there is no session to switch yet: the button shows how the settings start a chat, and a press puts
// a mention into the message that starts this one the other way; pressed again, it takes the mention out.

import { Button, Composer, type ComposerValue, IconButton, Tooltip } from "@earendil-works/elanor-react";
import { type Context, type SessionId, uuidv7, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import {
	CallSplitIcon,
	CloseSmallIcon,
	ErrorLine,
	Popover,
	useAction,
	useHeld,
	useLinks,
	useMessages,
	usePopup,
} from "@earendil-works/pi-roam/v1/web";
import type { MentionChip } from "@earendil-works/pi-roam/v1/web/mentions";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useRef } from "react";
import { MentionBefore, OffMentionBefore } from "./before-rename.ts";
import { Director, DirectorMention, DirectorOffMention, MENTION_LABEL, OFF_LABEL } from "./contract.ts";
import styles from "./director.module.css";
import { messages } from "./messages.ts";
import { type RolesHere, useRolesHere } from "./roles.ts";

const MODE = ["mode"] as const;
const NO_READ = [] as const;

/** The button beside Send. */
export function DirectorButton({ where }: ComposerButtonProps) {
	return where.session === undefined ? (
		<StartButton workspace={where.workspace} />
	) : (
		<SessionButton conversation={where.conversation} session={where.session} />
	);
}

/** Whether each of the plugin's mentions starts the session in the mode; a draft may have those from before the rename. */
const STARTS_ON: ReadonlyMap<string, boolean> = new Map([
	[DirectorMention.name, true],
	[MentionBefore.name, true],
	[DirectorOffMention.name, false],
	[OffMentionBefore.name, false],
]);

/**
 * Where the plugin's mentions stand in `value`, each with the space after it and whether it starts the session in the
 * mode or without it; a chip counts as one character.
 */
function mentionsIn(value: ComposerValue<MentionChip>): { on: boolean; start: number; end: number }[] {
	const found = [];
	let start = 0;
	for (const [index, segment] of value.entries()) {
		if (typeof segment === "string") {
			start += segment.length;
			continue;
		}
		const on = STARTS_ON.get(segment.type);
		if (on !== undefined) {
			const after = value[index + 1];
			const end = start + (typeof after === "string" && after.startsWith(" ") ? 2 : 1);
			found.push({ on, start, end });
		}
		start += 1;
	}
	return found;
}

function StartButton({ workspace }: { readonly workspace: WorkspaceId }) {
	const roles = useRolesHere(workspace, "new");
	const actions = Composer.useActions<MentionChip>();
	// With both mentions the session starts in the mode.
	const chosen = Composer.useValue<MentionChip, boolean | undefined>((value) => {
		const mentions = mentionsIn(value);
		return mentions.length === 0 ? undefined : mentions.some(({ on }) => on);
	});
	const byDefault = startsOn(roles);
	const on = chosen ?? byDefault;
	const toggle = () => {
		const writing = document.activeElement?.closest("[data-composer]") != null;
		// From the last, so the places of those before stay right.
		for (const { start, end } of mentionsIn(actions.getValue()).reverse()) actions.insert("", { at: { start, end } });
		if (on === byDefault) {
			const [type, label] = on ? [DirectorOffMention, OFF_LABEL] : [DirectorMention, MENTION_LABEL];
			const mention: MentionChip = { kind: "mention", id: uuidv7(), label, type: type.name, subject: {} };
			actions.insert([mention, " "], { at: { start: 0, end: 0 } });
		}
		// Back to where the person writes; without a focus there already it would raise a phone's keyboard.
		if (writing) actions.focus({ at: "end" });
	};
	return <Toggle on={on} onToggle={toggle} roles={roles} workspace={workspace} />;
}

/** Whether a new chat starts in the mode where `roles` apply; `undefined` while that isn't known. */
function startsOn(roles: RolesHere): boolean | undefined {
	return roles.kind === "loading" ? undefined : roles.kind === "ready" && roles.startsOn;
}

function SessionButton({
	session,
	conversation,
}: {
	readonly session: SessionId;
	readonly conversation: ConversationKey | undefined;
}) {
	const director = useDirector(session, conversation);
	const roles = useRolesHere(session, "own");
	const action = useAction(director?.can.configure);
	const configure = director?.can.configure;
	if (director === undefined || configure === undefined) return null;
	const { mode } = director.data;
	const on = mode.undecided ? startsOn(roles) : mode.on;
	return (
		<Toggle
			error={action.error}
			on={on}
			onToggle={() => action.run((ctx) => (on ? configure.exit(ctx) : configure.enter(ctx)))}
			pending={action.pending}
			roles={roles}
			workspace={session}
		/>
	);
}

/** The session's mode, in its main conversation. */
function useDirector(session: SessionId, conversation: ConversationKey | undefined) {
	const main = useMainConversation(session);
	const shown = main.kind === "ready" && main.main === conversation;
	const hold = useHeld(Director, shown ? { session } : undefined, MODE);
	return hold.kind === "ready" ? hold.held : undefined;
}

/**
 * The switch: one press turns the mode on or off. Without a role that can be used here it opens the settings instead;
 * where the settings are disabled there is none, but for turning a mode off that is on.
 */
function Toggle({
	on,
	onToggle,
	roles,
	workspace,
	pending = false,
	error,
}: {
	/** `undefined` while it isn't known. */
	readonly on: boolean | undefined;
	readonly onToggle: () => unknown;
	readonly roles: RolesHere;
	readonly workspace: WorkspaceId;
	readonly pending?: boolean;
	readonly error?: string | undefined;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const refusal = usePopup();
	const place = useRef<HTMLSpanElement>(null);
	if (roles.kind === "none" && !on) return null;
	const setUp = !on && roles.kind === "ready" && !roles.usable;
	const label = on === undefined ? t("title") : on ? t("turnOff") : setUp ? t("setUp") : t("turnOn");
	const press = async () => {
		refusal.onOpenChange(false);
		if (setUp) return links.open({ kind: "thing", workspace, thing: roles.thing }, { kind: "settings" });
		await onToggle();
		refusal.onOpenChange(true);
	};
	const button = (
		<IconButton
			aria-label={label}
			aria-pressed={on}
			className={styles.toggle}
			data-director-button={on === undefined ? "loading" : on ? "on" : setUp ? "set-up" : "off"}
			disabled={pending || (!on && roles.kind === "loading")}
			hierarchy="tertiary"
			onClick={() => void press()}
		>
			<CallSplitIcon />
		</IconButton>
	);
	return (
		<Popover.Root popup={{ ...refusal, open: refusal.open && error !== undefined }}>
			<Tooltip.Root>
				<span className={styles.place} ref={place}>
					<Tooltip.Trigger render={button} />
				</span>
				<Tooltip.Portal>
					<Tooltip.Positioner side="top">
						<Tooltip.Popup>{label}</Tooltip.Popup>
					</Tooltip.Positioner>
				</Tooltip.Portal>
			</Tooltip.Root>
			<Popover.Portal>
				<Popover.Positioner align="end" anchor={place} side="top" sideOffset={4}>
					<Popover.Popup className={styles.refusal} data-director-refusal="">
						<ErrorLine text={error} />
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}

/** The line under a session's composer: the mode while on, or the workers that may still run after it. */
export function DirectorLine({ where: { session, conversation } }: ComposerButtonProps) {
	return session === undefined || conversation === undefined ? null : (
		<Line conversation={conversation} session={session} />
	);
}

function Line({ session, conversation }: { readonly session: SessionId; readonly conversation: ConversationKey }) {
	const { t } = useMessages(messages);
	const director = useDirector(session, conversation);
	const roles = useRolesHere(session, "own");
	const action = useAction(director?.can.configure);
	const feed = useHeld(AgentConversation, director === undefined ? undefined : { session, conversation }, NO_READ);
	const send = feed.kind === "ready" ? feed.held.can.send : undefined;
	const debrief = useAction(send);
	if (director === undefined) return null;
	const { mode } = director.data;
	const { stopping } = mode;
	const on = mode.undecided ? startsOn(roles) === true : mode.on;
	const configure = director.can.configure;
	if (!on && stopping === 0) return null;
	return (
		<div className={styles.line} data-director-line={on ? "on" : "stopping"}>
			<span>{on ? t("on") : t("stillRunning", stopping)}</span>
			<span className={styles.actions}>
				{mode.on && send !== undefined ? (
					<Button
						data-director-debrief=""
						density="compact"
						hierarchy="tertiary"
						onClick={() =>
							debrief.run((ctx: Context) =>
								send.submit(
									{ parts: [t("debriefRequest")], whenBusy: "followUp", to: "agent", requestId: uuidv7() },
									ctx,
								),
							)
						}
						pending={debrief.pending}
					>
						{t("debrief")}
					</Button>
				) : null}
				{on && configure !== undefined ? (
					<Button
						data-director-off=""
						density="compact"
						hierarchy="tertiary"
						onClick={() => action.run((ctx) => configure.exit(ctx))}
						pending={action.pending}
					>
						{t("off")}
					</Button>
				) : null}
				{!on && configure !== undefined ? (
					<IconButton
						aria-label={t("dismiss")}
						data-director-dismiss=""
						density="compact"
						hierarchy="tertiary"
						onClick={() => action.run((ctx) => configure.dismiss(ctx))}
					>
						<CloseSmallIcon />
					</IconButton>
				) : null}
			</span>
			<ErrorLine text={action.error ?? debrief.error} />
		</div>
	);
}
