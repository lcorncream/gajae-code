import { afterEach, beforeEach, describe, expect, test, vi } from "bun:test";
import { type AuthCredentialStore, AuthStorage, SqliteAuthCredentialStore } from "../src/auth-storage";
import * as oauthUtils from "../src/utils/oauth";
import type { OAuthCredentials } from "../src/utils/oauth/types";

const HOUR_MS = 60 * 60 * 1000;

function oauth(email: string | undefined, accountId: string | undefined, projectId?: string) {
	return {
		type: "oauth" as const,
		access: `access-secret-${email ?? accountId ?? projectId}`,
		refresh: `refresh-secret-${email ?? accountId ?? projectId}`,
		expires: Date.now() + HOUR_MS,
		email,
		accountId,
		projectId,
	};
}

describe("AuthStorage selected credential identity", () => {
	let store: AuthCredentialStore | null = null;
	let authStorage: AuthStorage | null = null;

	beforeEach(async () => {
		store = await SqliteAuthCredentialStore.open(":memory:");
		authStorage = new AuthStorage(store, { rankingStrategyResolver: () => undefined });
		vi.spyOn(oauthUtils, "getOAuthApiKey").mockImplementation(async (_provider, credentials) => {
			const credential = Object.values(credentials).find(
				(candidate): candidate is OAuthCredentials =>
					typeof candidate === "object" && candidate !== null && "access" in candidate,
			);
			return credential ? { apiKey: "resolved-api-secret", newCredentials: credential } : null;
		});
	});

	afterEach(() => {
		vi.restoreAllMocks();
		authStorage?.close();
		store = null;
		authStorage = null;
	});

	test("runtime pin overrides the session-sticky OAuth credential", async () => {
		if (!authStorage) throw new Error("test setup failed");
		await authStorage.set("anthropic", [
			oauth("alice@example.com", "acct-alice"),
			oauth("bob@example.com", "acct-bob"),
		]);
		await authStorage.getApiKey("anthropic", "sticky-session");
		const sticky = authStorage.getEffectiveSelectedCredentialSelector("anthropic", "sticky-session");
		const runtimeEmail = sticky?.value === "alice@example.com" ? "bob@example.com" : "alice@example.com";

		authStorage.setRuntimeCredentialSelector("anthropic", { kind: "email", value: runtimeEmail });

		expect(authStorage.getEffectiveSelectedCredentialSelector("anthropic", "sticky-session")).toEqual({
			kind: "email",
			value: runtimeEmail,
		});
	});

	test("session-sticky selection is returned when no runtime pin exists", async () => {
		if (!authStorage) throw new Error("test setup failed");
		await authStorage.set("anthropic", [oauth("alice@example.com", "acct-alice")]);

		await authStorage.getApiKey("anthropic", "sticky-session");

		expect(authStorage.getEffectiveSelectedCredentialSelector("anthropic", "sticky-session")).toEqual({
			kind: "email",
			value: "alice@example.com",
		});
	});

	test("removing the runtime pin falls back to the session-sticky credential", async () => {
		if (!authStorage) throw new Error("test setup failed");
		await authStorage.set("anthropic", [
			oauth("alice@example.com", "acct-alice"),
			oauth("bob@example.com", "acct-bob"),
		]);
		await authStorage.getApiKey("anthropic", "sticky-session");
		const sticky = authStorage.getEffectiveSelectedCredentialSelector("anthropic", "sticky-session");
		if (!sticky) throw new Error("expected sticky credential");
		const runtimeEmail = sticky.value === "alice@example.com" ? "bob@example.com" : "alice@example.com";
		authStorage.setRuntimeCredentialSelector("anthropic", { kind: "email", value: runtimeEmail });

		authStorage.removeRuntimeCredentialSelector("anthropic");

		expect(authStorage.getEffectiveSelectedCredentialSelector("anthropic", "sticky-session")).toEqual(sticky);
	});

	test("returns no effective selection for a session that has not used a stored credential", async () => {
		if (!authStorage) throw new Error("test setup failed");
		await authStorage.set("anthropic", [oauth("alice@example.com", "acct-alice")]);

		expect(authStorage.getEffectiveSelectedCredentialSelector("anthropic", "unused-session")).toBeUndefined();
		expect(authStorage.getEffectiveSelectedCredentialSelector("openai-codex", "unused-session")).toBeUndefined();
	});

	test("lists defensive OAuth identities for both supported providers without credential secrets", async () => {
		if (!authStorage) throw new Error("test setup failed");
		await authStorage.set("anthropic", [
			{ type: "api_key", key: "api-key-secret" },
			oauth("alice@example.com", "acct-alice", "project-alice"),
		]);
		await authStorage.set("openai-codex", [oauth("codex@example.com", "acct-codex")]);

		const anthropic = authStorage.listCredentialIdentities("anthropic");
		const codex = authStorage.listCredentialIdentities("openai-codex");
		const serialized = JSON.stringify({ anthropic, codex });

		expect(anthropic).toEqual([
			expect.objectContaining({ type: "api_key" }),
			expect.objectContaining({
				type: "oauth",
				email: "alice@example.com",
				accountId: "acct-alice",
				projectId: "project-alice",
			}),
		]);
		expect(codex).toEqual([
			expect.objectContaining({ type: "oauth", email: "codex@example.com", accountId: "acct-codex" }),
		]);
		expect(serialized).not.toContain("api-key-secret");
		expect(serialized).not.toContain("access-secret-");
		expect(serialized).not.toContain("refresh-secret-");
		expect(serialized).not.toContain("resolved-api-secret");
	});
});
