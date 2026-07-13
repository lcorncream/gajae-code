import type { AuthCredentialIdentity, AuthCredentialSelector } from "@gajae-code/ai";

export type AccountProvider = "anthropic" | "openai-codex";

export interface SelectableOAuthAccount {
	identity: AuthCredentialIdentity;
	selector: AuthCredentialSelector;
	label: string;
}

/** Normalize only the providers supported by the native TUI account chooser. */
export function normalizeAccountProvider(provider: string | undefined): AccountProvider | undefined {
	const normalized = provider?.trim().toLowerCase();
	if (normalized === "anthropic" || normalized === "openai-codex") return normalized;
	return undefined;
}

export function filterOAuthCredentialIdentities(
	identities: readonly AuthCredentialIdentity[],
): AuthCredentialIdentity[] {
	return identities.filter(identity => identity.type === "oauth").map(identity => ({ ...identity }));
}

/** Select the stable, secret-free selector for an identity. */
export function selectorForCredentialIdentity(identity: AuthCredentialIdentity): AuthCredentialSelector {
	if (identity.email?.trim()) return { kind: "email", value: identity.email.trim() };
	if (identity.accountId?.trim()) return { kind: "account", value: identity.accountId.trim() };
	if (identity.projectId?.trim()) return { kind: "project", value: identity.projectId.trim() };
	return { kind: "id", value: String(identity.id) };
}

export function credentialSelectorsEqual(
	left: AuthCredentialSelector | undefined,
	right: AuthCredentialSelector | undefined,
): boolean {
	if (!left || !right || left.kind !== right.kind) return false;
	return left.kind === "email" ? left.value.toLowerCase() === right.value.toLowerCase() : left.value === right.value;
}

function maskEmail(email: string): string {
	const at = email.indexOf("@");
	if (at <= 0) return "OAuth account";
	const local = email.slice(0, at);
	const domain = email.slice(at + 1);
	return `${local.slice(0, 2)}*****@${domain}`;
}

/** Render an identity without exposing credential material. */
export function maskCredentialIdentity(identity: AuthCredentialIdentity): string {
	const email = identity.email?.trim();
	return email ? maskEmail(email) : "OAuth account";
}

export function selectableOAuthAccountsForProvider(
	identities: readonly AuthCredentialIdentity[],
): SelectableOAuthAccount[] {
	return filterOAuthCredentialIdentities(identities).map(identity => ({
		identity,
		selector: selectorForCredentialIdentity(identity),
		label: maskCredentialIdentity(identity),
	}));
}
