import { Check, FolderOpen, GitBranch } from "@/components/app-icons";
import { type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { type Bot, botRepoInputs, useBots, useReplaceBotRepos, useUpdateBot } from "../../hooks/useBots";
import { useWorkspaceQuery } from "../../hooks/useWorkspaceQuery";
import { apiErrorMessage } from "../../lib/api-client";
import {
	BOT_ROLE_HINT_KEYS,
	BOT_ROLE_LABEL_KEYS,
	type BotRole,
	botRoleOf,
	botRoleWorksInSeveralRepos,
	botSettingsWithRole,
	NAMED_BOT_ROLES,
} from "../../lib/bot-role";
import {
	answerSetup,
	type BotSetupRecord,
	type BotSetupStep,
	botRepoCandidates,
	isLater,
	openSetupStep,
	reopenSetupStep,
	setupRole,
	setupSteps,
} from "../../lib/bot-setup";
import { botColorVar } from "../../lib/bot-palette";
import { cn } from "../../lib/utils";
import { CLOUD_PROJECT_KIND, STANDALONE_WORKSPACE_ID } from "../../types/workspace";
import { formatMessageTimestamp } from "../chat/ChatTimelineItems";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { BotMascot } from "./BotMascot";
import { useBotRepoAdding } from "./BotRepoAdder";

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");
/** The roles in the order the role question letters them. */
const ROLE_ORDER: BotRole[] = [...NAMED_BOT_ROLES, "custom"];
/** A question, open or answered, as a card in the bot's message. */
const CARD_CLASS = "w-full max-w-[35rem] rounded-2xl bg-card px-1.5 pb-1.5 ring-1 ring-border";

/** A choice's letter, filled in the bot's colour once picked. */
function LetterBadge({ letter, color, picked, children }: { letter?: string; color: string; picked?: boolean; children?: ReactNode }) {
	return (
		<span
			aria-hidden="true"
			className={cn(
				"flex size-[1.375rem] shrink-0 items-center justify-center rounded-md text-[0.6875rem] font-semibold",
				picked ? "text-neutral-950" : "text-muted-foreground ring-1 ring-inset ring-foreground/10",
			)}
			style={picked ? { backgroundColor: botColorVar(color) } : undefined}
		>
			{children ?? letter}
		</span>
	);
}

function useSetupQuestion(record: BotSetupRecord, step: BotSetupStep): string {
	const { t } = useTranslation();
	if (step === "role") return t("bots.setup.roleQuestion");
	return botRoleWorksInSeveralRepos(setupRole(record)) ? t("bots.setup.reposQuestion") : t("bots.setup.repoQuestion");
}

function SetupRecord({ bot, record, step, onChange, disabled }: {
	bot: Bot;
	record: BotSetupRecord;
	step: BotSetupStep;
	onChange?: () => void;
	disabled?: boolean;
}) {
	const { t } = useTranslation();
	const question = useSetupQuestion(record, step);
	const answer = record[step];
	const change = onChange ? (
		<Button variant="quiet" size="xs" className="ml-auto shrink-0 text-muted-foreground" disabled={disabled} onClick={onChange}>
			{t("bots.setup.change")}
		</Button>
	) : null;
	const rowClass = "flex min-h-10 min-w-0 items-center gap-3 px-2.5 py-1 text-sm text-foreground";
	let rows: ReactNode;
	if (!answer || isLater(answer)) {
		rows = (
			<div className={rowClass}>
				<span className="min-w-0 truncate text-muted-foreground">{t("bots.setup.later")}</span>
				{change}
			</div>
		);
	} else if ("role" in answer) {
		rows = (
			<div className={rowClass}>
				<LetterBadge letter={LETTERS[ROLE_ORDER.indexOf(answer.role)]} color={bot.color} picked />
				<span className="min-w-0 truncate">{answer.role === "custom" && answer.text ? answer.text : t(BOT_ROLE_LABEL_KEYS[answer.role])}</span>
				{change}
			</div>
		);
	} else {
		rows = answer.names.map((name, index) => (
			<div key={`${index}:${name}`} className={rowClass}>
				<LetterBadge color={bot.color} picked><Check className="size-3" /></LetterBadge>
				<span className="min-w-0 truncate">{name}</span>
				{index === 0 ? change : null}
			</div>
		));
	}
	return (
		<li className={cn(CARD_CLASS, "pt-2.5")} data-setup-record={step}>
			<p className="px-3 pt-0.5 pb-1.5 text-sm text-muted-foreground">{question}</p>
			{rows}
		</li>
	);
}

/**
 * A bot's setup answers as a record in its chat: each question and the answer
 * given. Shown in the thread only; none of it is sent to the bot.
 */
export function BotSetupRecords({ bot, record, onChange, disabled }: {
	bot: Bot;
	record: BotSetupRecord;
	/** Reopens a question; absent once setup is done. */
	onChange?: (step: BotSetupStep) => void;
	disabled?: boolean;
}) {
	const { t } = useTranslation();
	const answered = setupSteps(record).filter((step) => record[step]);
	if (answered.length === 0) return null;
	return (
		<ol aria-label={t("bots.setup.answers")} className="flex flex-col gap-3.5">
			{answered.map((step) => (
				<SetupRecord key={step} bot={bot} record={record} step={step} disabled={disabled} onChange={onChange ? () => onChange(step) : undefined} />
			))}
		</ol>
	);
}

type Choice = {
	id: string;
	label: string;
	hint?: string;
	badge?: string;
	/** Shown on hover (a repo's path). */
	title?: string;
	/** Set on a choice that toggles (a repo): its letter fills in once picked. */
	checked?: boolean;
	/** Opens a field for the user's own words. */
	field?: { placeholder: string; onSubmit: (text: string) => void };
	onChoose?: () => void;
};

function ChoiceBody({ letter, choice, color }: { letter: string; choice: Choice; color: string }) {
	return (
		<>
			<LetterBadge letter={letter} color={color} picked={choice.checked} />
			<span className="flex min-w-0 flex-1 flex-col">
				<span className="truncate text-sm text-foreground">{choice.label}</span>
				{choice.hint ? <span className="truncate text-xs text-muted-foreground">{choice.hint}</span> : null}
			</span>
			{choice.badge ? <span className="shrink-0 text-xs text-muted-foreground">{choice.badge}</span> : null}
		</>
	);
}

const choiceClass = (active: boolean) =>
	cn(
		"flex min-h-10 w-full min-w-0 items-center justify-start gap-3 whitespace-normal rounded-[0.625rem] px-2.5 py-1 text-left focus-visible:ring-2 focus-visible:ring-ring/60",
		active && "bg-accent/50",
	);

/**
 * One open question as a card of lettered choices, with its actions in a footer
 * row. Answer by click, by the letter key, or with the arrows and Enter. A
 * choice with a field opens it in place; Enter there saves it and Escape closes
 * it. A choice that toggles (a repo) fills its letter in the bot's colour.
 */
function QuestionCard({ question, hint, color, choices, busy, error, footerStart, footerEnd }: {
	question: string;
	hint?: string;
	/** The bot's look, which fills a picked choice's letter. */
	color: string;
	choices: Choice[];
	busy: boolean;
	error?: string;
	footerStart?: ReactNode;
	footerEnd?: ReactNode;
}) {
	const cardRef = useRef<HTMLDivElement>(null);
	const [active, setActive] = useState(0);
	const [fieldOpen, setFieldOpen] = useState<string>();
	const [draft, setDraft] = useState("");
	useEffect(() => {
		setActive(0);
		setFieldOpen(undefined);
		setDraft("");
		cardRef.current?.focus({ preventScroll: true });
	}, [question]);

	const choose = (index: number) => {
		const choice = choices[index];
		if (!choice || busy) return;
		setActive(index);
		if (choice.field) {
			setFieldOpen(choice.id);
			return;
		}
		choice.onChoose?.();
	};

	const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		if (event.target instanceof HTMLInputElement || event.metaKey || event.ctrlKey || event.altKey) return;
		const letter = LETTERS.indexOf(event.key.toUpperCase());
		if (event.key.length === 1 && letter >= 0 && letter < choices.length) {
			event.preventDefault();
			choose(letter);
		} else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && choices.length > 0) {
			event.preventDefault();
			const step = event.key === "ArrowDown" ? 1 : -1;
			setActive((current) => (current + step + choices.length) % choices.length);
		} else if (event.key === "Enter" && event.target === cardRef.current) {
			event.preventDefault();
			choose(active);
		}
	};

	return (
		<div
			ref={cardRef}
			tabIndex={-1}
			role="group"
			aria-label={question}
			onKeyDown={onKeyDown}
			className={cn(CARD_CLASS, "pt-3 outline-none")}
			data-setup-question=""
		>
			<p className={cn("px-3 pt-0.5 text-sm font-medium text-foreground", hint ? "pb-0.5" : "pb-2")}>{question}</p>
			{hint ? <p className="px-3 pb-2 text-xs text-muted-foreground">{hint}</p> : null}
			<ul className="flex flex-col">
				{choices.map((choice, index) => {
					const letter = LETTERS[index] ?? "";
					if (choice.field && fieldOpen === choice.id) {
						const submit = () => {
							const text = draft.trim();
							if (text) choice.field?.onSubmit(text);
						};
						return (
							<li key={choice.id} className="flex min-h-10 items-center gap-3 px-2.5 py-1">
								<LetterBadge letter={letter} color={color} />
								<Input
									aria-label={choice.label}
									autoFocus
									value={draft}
									maxLength={4096}
									disabled={busy}
									placeholder={choice.field.placeholder}
									onChange={(event) => setDraft(event.target.value)}
									onKeyDown={(event) => {
										if (event.key === "Enter") {
											event.preventDefault();
											submit();
										}
										if (event.key === "Escape") {
											event.preventDefault();
											setFieldOpen(undefined);
											cardRef.current?.focus();
										}
									}}
									className="h-8"
								/>
							</li>
						);
					}
					return (
						<li key={choice.id}>
							<Button
								type="button"
								variant="ghost"
								size="none"
								disabled={busy}
								title={choice.title}
								aria-pressed={choice.checked}
								className={choiceClass(active === index)}
								onMouseEnter={() => setActive(index)}
								onClick={() => choose(index)}
							>
								<ChoiceBody letter={letter} choice={choice} color={color} />
							</Button>
						</li>
					);
				})}
			</ul>
			{error ? <p role="alert" className="px-3 pt-1 text-sm text-error">{error}</p> : null}
			{footerStart || footerEnd ? (
				<div className="mx-1 mt-1.5 flex flex-wrap items-center gap-1.5 border-t border-border px-0.5 pt-2 pb-0.5">
					{footerStart}
					<span className="flex-1" />
					{footerEnd}
				</div>
			) : null}
		</div>
	);
}

/** When the bot was made, the first time in its chat: "Today 2:58 PM" on its first day. */
function createdLabel(iso: string, language: string): string {
	const time = formatMessageTimestamp(iso);
	const created = new Date(iso);
	if (Number.isNaN(created.getTime()) || created.toDateString() !== new Date().toDateString()) return time;
	const today = new Intl.RelativeTimeFormat(language, { numeric: "auto" }).format(0, "day");
	return `${today.charAt(0).toLocaleUpperCase(language)}${today.slice(1)} ${time}`;
}

/** The bot's greeting, opening its setup and, once setup is done, its chat: the time, then its face and hello. */
export function BotSetupGreeting({ bot }: { bot: Bot }) {
	const { t, i18n } = useTranslation();
	return (
		<>
			<p className="self-center text-xs tabular-nums text-muted-foreground">{createdLabel(bot.createdAt, i18n.language)}</p>
			<p className="flex items-center gap-2.5 text-sm text-foreground">
				<BotMascot color={bot.color} size="sm" />
				<span className="min-w-0">{t("bots.setup.intro", { name: bot.name })}</span>
			</p>
		</>
	);
}

/**
 * A new bot's setup, asked at the top of its chat as the bot's first message:
 * the time and a greeting, then its questions one at a time (its role, then
 * its repos), each answered question kept as a record with Change. Answers
 * save to the bot through the API and are never sent to it as messages. The
 * last answer marks the setup done; the chat stays as it is.
 */
export function BotSetup({ bot, record, onRecord }: {
	bot: Bot;
	record: BotSetupRecord;
	onRecord: (record: BotSetupRecord) => void;
}) {
	const { t } = useTranslation();
	const update = useUpdateBot();
	const replaceRepos = useReplaceBotRepos();
	const { data: bots = [] } = useBots();
	const { data: workspaces = [] } = useWorkspaceQuery();
	const [error, setError] = useState<string>();
	const step = openSetupStep(record);
	// Only the question's wording depends on the role: every bot can pick several repos.
	const coordinates = botRoleWorksInSeveralRepos(setupRole(record));
	const busy = update.isPending || replaceRepos.isPending;

	const projects = useMemo(
		() => workspaces
			.filter((workspace) => !workspace.hostId && workspace.kind !== CLOUD_PROJECT_KIND && workspace.id !== STANDALONE_WORKSPACE_ID && !workspace.standaloneAgent && workspace.path)
			.map((workspace) => ({ path: workspace.path, name: workspace.name })),
		[workspaces],
	);
	const candidates = useMemo(() => botRepoCandidates(bots, projects), [bots, projects]);
	// Repos picked before Continue; it starts from the bot's own.
	const [picked, setPicked] = useState<string[]>(() => bot.repos.map((repo) => repo.path));
	const [added, setAdded] = useState<{ path: string; name: string }[]>([]);
	useEffect(() => setError(undefined), [step]);

	const save = async (work: () => Promise<unknown>, next: () => BotSetupRecord) => {
		setError(undefined);
		try {
			await work();
			onRecord(next());
		} catch (err) {
			setError(apiErrorMessage(err, t("bots.saveFailed")));
		}
	};

	const pickRole = (role: BotRole, text?: string) =>
		save(
			() => update.mutateAsync({ botId: bot.id, settings: botSettingsWithRole(bot, role, text) }),
			() => answerSetup(record, "role", text ? { role, text } : { role }),
		);
	// Add later leaves the role unset, clearing one picked before a Change.
	const roleLater = () =>
		save(
			() => (botRoleOf(bot).role ? update.mutateAsync({ botId: bot.id, settings: botSettingsWithRole(bot, undefined) }) : Promise.resolve()),
			() => answerSetup(record, "role", { later: true }),
		);
	const nameOf = (path: string) =>
		bot.repos.find((repo) => repo.path === path)?.name
		?? [...candidates, ...added].find((repo) => repo.path === path)?.name
		?? (path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || path);
	const setRepos = (paths: string[]) =>
		save(
			() => replaceRepos.mutateAsync({
				botId: bot.id,
				repos: paths.map((path) => botRepoInputs(bot.repos).find((repo) => repo.path === path) ?? { path }),
			}),
			() => answerSetup(record, "repos", { names: paths.map(nameOf) }),
		);
	// Add later leaves the bot with no repo, clearing ones picked before a Change, as the role's does.
	const reposLater = () =>
		save(
			() => (bot.repos.length > 0 ? replaceRepos.mutateAsync({ botId: bot.id, repos: [] }) : Promise.resolve()),
			() => answerSetup(record, "repos", { later: true }),
		);
	const addRepo = (path: string) => {
		setAdded((current) => (current.some((repo) => repo.path === path) ? current : [...current, { path, name: nameOf(path) }]));
		setPicked((current) => (current.includes(path) ? current : [...current, path]));
	};
	const adding = useBotRepoAdding({ onAdd: addRepo, existingPaths: picked });

	let choices: Choice[] = [];
	let footerStart: ReactNode;
	let footerEnd: ReactNode;
	const later = (onClick: () => void) => (
		<Button variant="quiet" size="sm" className="text-muted-foreground" disabled={busy} onClick={onClick}>
			{t("bots.setup.later")}
		</Button>
	);
	if (step === "role") {
		choices = [
			...NAMED_BOT_ROLES.map((role): Choice => ({
				id: role,
				label: t(BOT_ROLE_LABEL_KEYS[role]),
				hint: t(BOT_ROLE_HINT_KEYS[role]),
				onChoose: () => void pickRole(role),
			})),
			{ id: "custom", label: t("bots.setup.other"), field: { placeholder: t("bots.setup.otherPlaceholder"), onSubmit: (text) => void pickRole("custom", text) } },
		];
		footerEnd = later(() => void roleLater());
	} else if (step === "repos") {
		const shown = [...candidates, ...added.filter((repo) => !candidates.some((candidate) => candidate.path === repo.path)).map((repo) => ({ ...repo, lastUsed: false }))];
		choices = shown.map((repo): Choice => ({
			id: repo.path,
			label: repo.name,
			title: repo.path,
			badge: repo.lastUsed ? t("bots.setup.lastUsed") : undefined,
			checked: picked.includes(repo.path),
			onChoose: () => setPicked((current) => (current.includes(repo.path) ? current.filter((path) => path !== repo.path) : [...current, repo.path])),
		}));
		footerStart = (
			<>
				<Button variant="quiet" size="sm" className="text-muted-foreground" disabled={busy} onClick={() => adding.openFolder()}>
					<FolderOpen aria-hidden="true" />
					{t("bots.repos.openFolder")}
				</Button>
				<Button variant="quiet" size="sm" className="text-muted-foreground" disabled={busy} onClick={() => adding.openClone()}>
					<GitBranch aria-hidden="true" />
					{t("bots.repos.clone")}
				</Button>
			</>
		);
		footerEnd = (
			<>
				{later(reposLater)}
				<Button variant="primary" size="sm" disabled={busy || picked.length === 0} onClick={() => void setRepos(picked)}>
					{t("bots.setup.continue")}
				</Button>
			</>
		);
	}

	return (
		<div className="flex flex-col gap-3.5" data-bot-setup="">
			<BotSetupGreeting bot={bot} />
			<BotSetupRecords bot={bot} record={record} disabled={busy} onChange={(answered) => onRecord(reopenSetupStep(record, answered))} />
			{step ? (
				<QuestionCard
					question={step === "role" ? t("bots.setup.roleQuestion") : coordinates ? t("bots.setup.reposQuestion") : t("bots.setup.repoQuestion")}
					hint={step === "repos" ? t("bots.setup.pickMore") : undefined}
					color={bot.color}
					choices={choices}
					busy={busy}
					error={error}
					footerStart={footerStart}
					footerEnd={footerEnd}
				/>
			) : null}
			{adding.elements}
		</div>
	);
}
