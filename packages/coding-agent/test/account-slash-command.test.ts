import { describe, expect, it, vi } from "bun:test";
import type { AuthCredentialIdentity, AuthCredentialSelector } from "@gajae-code/ai";
import { initTheme, theme } from "@gajae-code/coding-agent/modes/theme/theme";
import type { InteractiveModeContext } from "@gajae-code/coding-agent/modes/types";
import { handleAccountSlashCommand } from "@gajae-code/coding-agent/slash-commands/builtin-registry";
import {
	maskCredentialIdentity,
	selectableOAuthAccountsForProvider,
} from "@gajae-code/coding-agent/slash-commands/helpers/account-selection";

await initTheme(false);

function stripAnsi(text: string): string {
	return text.replace(/\x1b\[[0-9;]*m/g, "");
}

function oauthIdentity(
	id: number,
	email: string | undefined,
	accountId: string | undefined,
	projectId?: string,
): AuthCredentialIdentity {
	return { id, type: "oauth", email, accountId, projectId };
}

function runtime(opts: {
	provider?: string;
	modelId?: string;
	identities?: AuthCredentialIdentity[];
	selectionIndex?: number;
	cancel?: boolean;
	currentSelector?: AuthCredentialSelector;
	sessionId?: string;
}) {
	const showStatus = vi.fn();
	const setText = vi.fn();
	const requestRender = vi.fn();
	const reload = vi.fn(async () => {});
	const listCredentialIdentities = vi.fn(() => opts.identities ?? []);
	const setRuntimeCredentialSelector = vi.fn();
	const removeRuntimeCredentialSelector = vi.fn();
	const getEffectiveSelectedCredentialSelector = vi.fn(() => opts.currentSelector);
	const showHookSelector = vi.fn(
		async (
			_title: string,
			options: string[],
			_dialogOptions?: { initialIndex?: number },
		): Promise<string | undefined> => (opts.cancel ? undefined : options[opts.selectionIndex ?? 1]),
	);
	const ctx = {
		showStatus,
		showHookSelector,
		editor: { setText },
		ui: { requestRender },
		session: {
			model: opts.provider ? { provider: opts.provider, id: opts.modelId ?? "claude-sonnet" } : undefined,
			sessionId: opts.sessionId,
			modelRegistry: {
				authStorage: {
					reload,
					listCredentialIdentities,
					setRuntimeCredentialSelector,
					removeRuntimeCredentialSelector,
					getEffectiveSelectedCredentialSelector,
				},
			},
		},
	} as unknown as InteractiveModeContext;
	return {
		runtime: { ctx, handleBackgroundCommand: () => undefined },
		showStatus,
		showHookSelector,
		setText,
		requestRender,
		reload,
		listCredentialIdentities,
		setRuntimeCredentialSelector,
		removeRuntimeCredentialSelector,
		getEffectiveSelectedCredentialSelector,
	};
}

describe("/account slash command", () => {
	it("selects the indexed Anthropic account and renders no credential secrets", async () => {
		const alice = oauthIdentity(1, "alice@example.com", "acct-secret-1234");
		const bob = oauthIdentity(2, "bob@example.com", "acct-secret-5678");
		const harness = runtime({
			provider: "anthropic",
			identities: [
				{
					...alice,
					access: "access-token-secret",
					refresh: "refresh-token-secret",
					key: "api-key-secret",
				} as AuthCredentialIdentity,
				bob,
			],
			selectionIndex: 2,
		});

		await handleAccountSlashCommand(harness.runtime);

		expect(harness.reload).toHaveBeenCalledTimes(1);
		expect(harness.listCredentialIdentities).toHaveBeenCalledWith("anthropic");
		expect(harness.setRuntimeCredentialSelector).toHaveBeenCalledWith("anthropic", {
			kind: "email",
			value: "bob@example.com",
		});
		const options = harness.showHookSelector.mock.calls[0]?.[1] ?? [];
		expect(stripAnsi(options[1] ?? "")).toBe("1. al*****@example.com");
		expect(stripAnsi(options[2] ?? "")).toBe("2. bo*****@example.com");
		expect(options.join(" ")).not.toContain("acct-secret");
		expect(options.join(" ")).not.toContain("account:");
		expect(options.join(" ")).not.toContain("project:");
		const visible = JSON.stringify({
			selector: harness.showHookSelector.mock.calls,
			status: harness.showStatus.mock.calls,
		});
		expect(visible).not.toContain("access-token-secret");
		expect(visible).not.toContain("refresh-token-secret");
		expect(visible).not.toContain("api-key-secret");
		expect(harness.showStatus).toHaveBeenCalledWith(`anthropic: ${maskCredentialIdentity(bob)}`);
	});

	it("marks exactly the runtime-selected account with a full success-colored label", async () => {
		const alice = oauthIdentity(1, "alice@example.com", "acct-alice");
		const bob = oauthIdentity(2, "bob@example.com", "acct-bob");
		const harness = runtime({
			provider: "anthropic",
			identities: [alice, bob],
			currentSelector: { kind: "email", value: "bob@example.com" },
			cancel: true,
		});

		await handleAccountSlashCommand(harness.runtime);

		const [, options, dialogOptions] = harness.showHookSelector.mock.calls[0] ?? [];
		const accounts = selectableOAuthAccountsForProvider([alice, bob]);
		expect(options).toEqual([
			"Automatic selection",
			`1. ${accounts[0]?.label}`,
			`2. ${theme.fg("success", `${accounts[1]?.label} (current)`)}`,
		]);
		expect(dialogOptions).toEqual({ initialIndex: 2 });
		expect(stripAnsi(options?.[2] ?? "")).toBe(`2. ${accounts[1]?.label} (current)`);
		expect((options?.[2] ?? "").includes(theme.fg("success", "").slice(0, -5))).toBe(true);
	});

	it("uses the session id when resolving a sticky current account", async () => {
		const alice = oauthIdentity(1, "alice@example.com", "acct-alice");
		const harness = runtime({
			provider: "anthropic",
			sessionId: "session-123",
			identities: [alice],
			currentSelector: { kind: "email", value: "alice@example.com" },
			cancel: true,
		});

		await handleAccountSlashCommand(harness.runtime);

		expect(harness.getEffectiveSelectedCredentialSelector).toHaveBeenCalledWith("anthropic", "session-123");
		const options = harness.showHookSelector.mock.calls[0]?.[1] ?? [];
		expect(stripAnsi(options[1] ?? "")).toContain("(current)");
	});

	it("marks Automatic selection current when no valid stored account is selected", async () => {
		const harness = runtime({
			provider: "anthropic",
			identities: [oauthIdentity(1, "alice@example.com", "acct-alice")],
			cancel: true,
		});

		await handleAccountSlashCommand(harness.runtime);

		const [, options, dialogOptions] = harness.showHookSelector.mock.calls[0] ?? [];
		expect(options?.[0]).toBe(theme.fg("success", "Automatic selection (current)"));
		expect(stripAnsi(options?.[0] ?? "")).toBe("Automatic selection (current)");
		expect(dialogOptions).toEqual({ initialIndex: 0 });
	});

	it("removes only the runtime selector for Automatic selection", async () => {
		const harness = runtime({
			provider: "anthropic",
			identities: [oauthIdentity(1, "alice@example.com", "acct-alice")],
			selectionIndex: 0,
		});

		await handleAccountSlashCommand(harness.runtime);

		expect(harness.removeRuntimeCredentialSelector).toHaveBeenCalledWith("anthropic");
		expect(harness.setRuntimeCredentialSelector).not.toHaveBeenCalled();
		expect(harness.showStatus).toHaveBeenCalledWith("anthropic: Automatic selection");
	});

	it("cancels without changing runtime selection", async () => {
		const harness = runtime({
			provider: "anthropic",
			identities: [oauthIdentity(1, "alice@example.com", "acct-alice")],
			cancel: true,
		});

		await handleAccountSlashCommand(harness.runtime);

		expect(harness.setRuntimeCredentialSelector).not.toHaveBeenCalled();
		expect(harness.removeRuntimeCredentialSelector).not.toHaveBeenCalled();
		expect(harness.setText).toHaveBeenCalledWith("");
		expect(harness.requestRender).toHaveBeenCalled();
	});

	it("reports unsupported providers and providers without OAuth accounts", async () => {
		const unsupported = runtime({ provider: "gemini", identities: [oauthIdentity(1, "a@b.com", "acct")] });
		await handleAccountSlashCommand(unsupported.runtime);
		expect(unsupported.showStatus).toHaveBeenCalledWith("/account: gemini 지원하지 않음.");
		expect(unsupported.showHookSelector).not.toHaveBeenCalled();

		const noOAuth = runtime({ provider: "anthropic", identities: [{ id: 1, type: "api_key" }] });
		await handleAccountSlashCommand(noOAuth.runtime);
		expect(noOAuth.showStatus).toHaveBeenCalledWith("anthropic OAuth account 없음.");
		expect(noOAuth.showHookSelector).not.toHaveBeenCalled();
	});

	it("supports openai-codex and maps duplicate masked labels by index", async () => {
		const first = oauthIdentity(1, undefined, "ab1111yz");
		const second = oauthIdentity(2, undefined, "ab2222yz");
		const harness = runtime({
			provider: " OPENAI-CODEX ",
			modelId: "gpt-5.4",
			identities: [first, second],
			selectionIndex: 2,
		});

		await handleAccountSlashCommand(harness.runtime);

		const options = harness.showHookSelector.mock.calls[0]?.[1] ?? [];
		expect(stripAnsi(options[1] ?? "").replace(/^1\. /, "")).toBe(stripAnsi(options[2] ?? "").replace(/^2\. /, ""));
		expect(harness.setRuntimeCredentialSelector).toHaveBeenCalledWith("openai-codex", {
			kind: "account",
			value: "ab2222yz",
		});
	});
});
