import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Bot } from "../../hooks/useBots";

const { state } = vi.hoisted(() => ({ state: { sessions: [] as object[] } }));
vi.mock("../../hooks/useBots", () => ({
	useBotSessions: () => ({ data: state.sessions }),
	useReplaceBotRepos: () => ({ mutateAsync: vi.fn(), isPending: false }),
	botRepoInputs: (repos: { path: string }[]) => repos.map((repo) => ({ path: repo.path })),
}));
vi.mock("./BotRepoAdder", () => ({ BotRepoAdder: ({ trigger }: { trigger: React.ReactNode }) => trigger }));
vi.mock("./BotSessionList", () => ({ BotSessionList: () => <ul aria-label="session rows" /> }));

import { BotOverviewCard } from "./BotOverviewCard";

const bot: Bot = {
	id: "b1",
	name: "Bot 1",
	color: "red",
	runtime: "local",
	homeSessionId: "home-1",
	settings: { version: 1 },
	repos: [],
	createdAt: "2026-11-01T00:00:00Z",
	updatedAt: "2026-11-01T00:00:00Z",
};

describe("BotOverviewCard", () => {
	beforeEach(() => {
		state.sessions = [];
	});

	it("asks for a repo, in the waiting colour, when the bot has none, and hides what it lacks", () => {
		render(<BotOverviewCard bot={bot} onOpen={vi.fn()} />);
		expect(screen.getByText("Add one to start")).toHaveClass("text-status-needs-you");
		expect(screen.getByRole("button", { name: "Add repo" })).toBeInTheDocument();
		expect(screen.queryByRole("region", { name: /Sessions/ })).not.toBeInTheDocument();
		expect(screen.queryByRole("region", { name: "Role" })).not.toBeInTheDocument();
	});

	it("shows the role first, in place of an objective, and its pencil opens the panel at it", async () => {
		const onOpen = vi.fn();
		state.sessions = [{ id: "s1" }];
		render(<BotOverviewCard bot={{ ...bot, objective: "Old objective", settings: { version: 1, role: "quick" } }} onOpen={onOpen} />);
		const parts = screen.getAllByRole("region").slice(1).map((part) => part.getAttribute("aria-label"));
		expect(parts).toEqual(["Role", "Repos", "Sessions"]);
		expect(screen.getByRole("region", { name: "Role" })).toHaveTextContent("Quick tasks");
		expect(screen.queryByText("Old objective")).not.toBeInTheDocument();
		await userEvent.click(screen.getByRole("button", { name: "Edit" }));
		expect(onOpen).toHaveBeenCalledWith("role");
	});

	it("never shows Specialist: a bot saved with it reads as its job's words", () => {
		render(<BotOverviewCard bot={{ ...bot, settings: { version: 1, role: "specialist" as "custom", roleDetail: "Review pull requests" } }} onOpen={vi.fn()} />);
		const role = screen.getByRole("region", { name: "Role" });
		expect(role).toHaveTextContent("Review pull requests");
		expect(role).not.toHaveTextContent("Specialist");
	});

	it("names a role of the user's own by their words", () => {
		render(<BotOverviewCard bot={{ ...bot, settings: { version: 1, role: "custom", roleDetail: "Release captain" } }} onOpen={vi.fn()} />);
		expect(screen.getByRole("region", { name: "Role" })).toHaveTextContent("Release captain");
	});

	it("shows each repo as a chip", () => {
		render(<BotOverviewCard bot={{ ...bot, repos: [{ id: "r1", name: "web", path: "/src/web", addedAt: "2026-11-01T00:00:00Z", setup: {} }] }} onOpen={vi.fn()} />);
		expect(screen.getByRole("region", { name: "Repos" })).toHaveTextContent("web");
		expect(screen.queryByText("Add one to start")).not.toBeInTheDocument();
	});
});
