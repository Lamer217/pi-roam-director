// The Director settings: whether new chats start in the mode, and the roles, each a row opening its form. An override
// starts as a copy of the settings above it and is changed once it is there.

import { Button, Field, Form, Stack, TextArea } from "@earendil-works/elanor-react";
import type { ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import {
	ActionRow,
	AddIcon,
	CallSplitIcon,
	ConfirmPopover,
	ErrorLine,
	InputRow,
	type MakeProps,
	RowList,
	RowNote,
	RowSheet,
	SwitchRow,
	type ThingSettingsProps,
	useAction,
	useMakeState,
	useMessages,
	useOverriddenStart,
	useRegistry,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { ModelPicker, shownChoice, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useState } from "react";
import { EffortDraft, EffortDrafts } from "./auto-effort/contract.web.ts";
import { FIRST_ROLES, fixed, MAX_ROLES, type Role, RolesKind } from "./contract.ts";
import styles from "./director.module.css";
import { messages } from "./messages.ts";
import { offers, SETTINGS, takesAuto } from "./roles.ts";

type Props = ThingSettingsProps<typeof RolesKind, typeof SETTINGS>;
type Edit = NonNullable<Props["held"]["can"]["edit"]>;
type Make = MakeProps<{ readonly roles: Role[]; readonly onByDefault: boolean }>;
/** What an override starts with. */
type Start = { readonly roles: readonly Role[]; readonly onByDefault: boolean };

const FIRST: Start = { roles: FIRST_ROLES, onByDefault: true };

/** The settings of one place. */
export function RolesSettings({ held, workspace, readOnly }: Props) {
	const { t } = useMessages(messages);
	const models = useModels(workspace);
	const [open, setOpen] = useState<{ readonly role: Role | undefined }>();
	const { roles, onByDefault } = held.data;
	const edit = readOnly ? undefined : held.can.edit;
	const start = useAction(edit);
	return (
		<Stack align="stretch" data-director-roles="" gap="xxSmall">
			<StartRow
				disabled={start.pending}
				on={onByDefault}
				onChange={
					edit === undefined ? undefined : (on) => void start.run((ctx) => edit.setOnByDefault({ on }, ctx))
				}
			/>
			<ErrorLine text={start.error} />
			<RowNote>{t("rolesNote")}</RowNote>
			<RoleRows
				models={models.rows}
				onAdd={edit === undefined || roles.length >= MAX_ROLES ? undefined : () => setOpen({ role: undefined })}
				onChoose={edit === undefined ? undefined : (role) => setOpen({ role })}
				roles={roles}
			/>
			<ErrorLine text={models.error} />
			{open === undefined || edit === undefined ? null : (
				<RowSheet
					data={{ "data-director-role-sheet": "" }}
					Icon={CallSplitIcon}
					line={null}
					onClose={() => setOpen(undefined)}
					title={open.role?.name ?? t("addRole")}
				>
					{({ close }) => (
						<RoleForm edit={edit} models={models.rows} onDone={close} role={open.role} workspace={workspace} />
					)}
				</RowSheet>
			)}
		</Stack>
	);
}

/** The step before an override is made: what it starts with. */
export function RolesMake({ overrides, ...props }: Make) {
	return overrides === undefined ? <MakeForm {...props} start={FIRST} /> : <FromAbove {...props} thing={overrides} />;
}

function FromAbove({ thing, ...props }: Make & { readonly thing: ThingId }) {
	const { start } = useOverriddenStart(
		RolesKind,
		props.workspace,
		thing,
		SETTINGS,
		({ roles, onByDefault }): Start => ({ roles, onByDefault }),
		FIRST,
	);
	return start === undefined ? null : <MakeForm {...props} start={start} />;
}

function MakeForm({ onState, workspace, start }: Make & { readonly start: Start }) {
	const { t } = useMessages(messages);
	const models = useModels(workspace);
	useMakeState(onState, () => ({ kind: "ready", input: { ...start, roles: [...start.roles] } }), [start]);
	return (
		<>
			<RowNote>{t("copyNote")}</RowNote>
			<StartRow on={start.onByDefault} />
			<RoleRows models={models.rows} roles={start.roles} />
		</>
	);
}

/** Whether new chats start in Director mode; read only without `onChange`. */
function StartRow({
	on,
	onChange,
	disabled = false,
}: {
	readonly on: boolean;
	readonly onChange?: ((on: boolean) => void) | undefined;
	readonly disabled?: boolean;
}) {
	const { t } = useMessages(messages);
	return (
		<RowList>
			<SwitchRow
				checked={on}
				data={{ "data-director-default": on ? "on" : "off" }}
				description={t("startOnAbout")}
				disabled={disabled}
				label={t("startOn")}
				{...(onChange === undefined ? {} : { onChange })}
			/>
		</RowList>
	);
}

/** The models a new session's agents get at `workspace`, or why they can't be shown. */
function useModels(workspace: WorkspaceId) {
	const hold = useSessionModels(workspace, "new");
	return {
		rows: hold.kind === "ready" ? hold.rows : undefined,
		error: hold.kind === "failed" ? hold.error : hold.kind === "unavailable" ? hold.why : undefined,
	};
}

function RoleRows({
	roles,
	models,
	onChoose,
	onAdd,
}: {
	readonly roles: readonly Role[];
	readonly models: readonly ProviderRows[] | undefined;
	readonly onChoose?: ((role: Role) => void) | undefined;
	readonly onAdd?: (() => void) | undefined;
}) {
	const { t } = useMessages(messages);
	return (
		<RowList>
			{roles.map((role) => (
				<ValueRow
					data={{ "data-director-role": role.name }}
					// The model on a line of its own: at the row's end Pi cuts it short beside a description.
					description={
						<span className={styles.role}>
							<RoleModel models={models} role={role} />
							<span>{role.about}</span>
						</span>
					}
					key={role.name}
					label={role.name}
					onChoose={onChoose === undefined ? undefined : () => onChoose(role)}
				/>
			))}
			{roles.length === 0 ? <ValueRow label={t("noRoles")} /> : null}
			{onAdd === undefined ? null : (
				<ActionRow data={{ "data-director-add": "" }} Icon={AddIcon} label={t("addRole")} onChoose={onAdd} />
			)}
		</RowList>
	);
}

/** A role's model and thinking level, on `auto` also the one it runs at while Auto effort is off, or that `auto` can't be used. */
function RoleModel({
	role: { model, auto },
	models,
}: {
	readonly role: Role;
	readonly models: readonly ProviderRows[] | undefined;
}) {
	const { t } = useMessages(messages);
	const offered = useRegistry(EffortDrafts) === true;
	if (model === null) return <span className={styles.needs}>{t("needsModel")}</span>;
	const { name, thinking } = shownChoice(models, model);
	if (models !== undefined && !offers(models, model))
		return <span className={styles.needs}>{t("modelGone", name)}</span>;
	const fixedLevel = thinking === "off" ? undefined : thinking;
	const level =
		auto === undefined
			? fixedLevel
			: !takesAuto(models, model)
				? t("autoUnavailable", thinking)
				: offered
					? t("auto")
					: t("autoOff", thinking);
	return <span className={styles.model}>{level === undefined ? name : `${name} · ${level}`}</span>;
}

/** One role's draft, saved whole. */
function RoleForm({
	role,
	models,
	edit,
	workspace,
	onDone,
}: {
	readonly role: Role | undefined;
	readonly models: readonly ProviderRows[] | undefined;
	readonly edit: Edit;
	readonly workspace: WorkspaceId;
	readonly onDone: () => void;
}) {
	const { t } = useMessages(messages);
	const action = useAction(edit);
	const [draft, setDraft] = useState<Role>(role ?? { name: "", about: "", model: null });
	const autoOffered = useRegistry(EffortDrafts) === true;
	const onAuto = (auto: boolean) => setDraft((now) => (auto ? { ...now, auto } : fixed(now)));
	const pick = (model: ModelChoice) =>
		setDraft((now) => {
			// The picker changes the model or its level, never both. A level is a pick against Auto also where Pi's own
			// picker is shown, which doesn't know it.
			const level = now.model?.provider === model.provider && now.model.model === model.model;
			return { ...(level ? fixed(now) : now), model };
		});
	const save = async () => {
		if (draft.name.trim() === "") return;
		const was = role === undefined ? {} : { was: role.name };
		const saved = await action.run((ctx) => edit.saveRole({ ...was, role: draft }, ctx));
		if (saved.kind === "done") onDone();
	};
	return (
		<Form aria-label={role?.name ?? t("addRole")} onFormSubmit={() => void save()}>
			<Stack align="stretch" gap="medium">
				<RowList>
					<InputRow
						autoFocus={role === undefined}
						data={{ "data-director-role-name": "" }}
						label={t("roleName")}
						onChange={(name) => setDraft({ ...draft, name: name.slice(0, 40) })}
						placeholder={t("roleNameHint")}
						value={draft.name}
					/>
					<EffortDraft.Provider value={{ auto: draft.auto === true, onAuto }}>
						<ModelPicker
							addProvidersAt={workspace}
							models={models}
							onChange={pick}
							onNone={() => setDraft((now) => ({ ...fixed(now), model: null }))}
							value={draft.model}
							variant="rows"
						/>
					</EffortDraft.Provider>
				</RowList>
				{draft.auto === true && draft.model !== null && !takesAuto(models, draft.model) ? (
					<RowNote data={{ "data-director-auto-unavailable": "" }}>{t("autoUnavailableNote")}</RowNote>
				) : draft.auto === true && !autoOffered ? (
					<RowNote data={{ "data-director-auto-off": "" }}>{t("autoOffNote")}</RowNote>
				) : null}
				<Field.Root>
					<Field.Label>{t("roleAbout")}</Field.Label>
					<TextArea
						data-director-role-about=""
						maxLength={400}
						onValueChange={(about: string) => setDraft((now) => ({ ...now, about }))}
						rows={3}
						value={draft.about}
					/>
				</Field.Root>
				<ErrorLine text={action.error} />
				<div className={styles.formActions}>
					{role === undefined ? null : (
						<ConfirmPopover
							act={t("remove")}
							onConfirm={async (ctx) => {
								await edit.removeRole({ name: role.name }, ctx);
								onDone();
							}}
							text={t("removeRoleText", role.name)}
							title={t("removeRole")}
							trigger={
								<Button data-director-role-remove="" hierarchy="secondary" semantic="negative">
									{t("remove")}
								</Button>
							}
						/>
					)}
					<Button
						data-director-role-save=""
						disabled={draft.name.trim() === ""}
						pending={action.pending}
						type="submit"
					>
						{t("save")}
					</Button>
				</div>
			</Stack>
		</Form>
	);
}
