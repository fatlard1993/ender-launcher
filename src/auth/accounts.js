import { chmod } from 'node:fs/promises';

import { readJson, writeJson } from '../json';
import { detail, warn } from '../out';
import { paths } from '../paths';
import { STORE_NAME, forgetSecret, keepSecret, readSecret, storeProblem } from '../secrets';
import { offlineProfile, offlineUuid } from './offline';
import { CLIENT_ID, fetchProfile, refresh, signIn, toMinecraft } from './microsoft';

/** Accounts stored before offline ones existed are all Microsoft ones. */
const kindOf = account => account.kind ?? 'microsoft';

const accountsPath = () => paths.accounts;

/**
 * A game keeps the token it launched with for as long as it stays open, and a Minecraft token lasts a day. One older
 * than an hour is renewed, so a launch always has nearly the whole day: a game left open overnight on a token near its
 * end has its joins refused by the next afternoon.
 */
const FRESH_FOR = 23 * 60 * 60_000;

/** What signs in as a Microsoft account, kept in the system's credential store rather than in accounts.json. */
const TOKENS = ['refreshToken', 'token'];

const holdsTokens = account => TOKENS.some(field => account[field] !== undefined);

const secretOf = name => `Microsoft sign in for ${name}`;

/** An account as accounts.json keeps it once its tokens are in the store: everything else, and where they are. */
const withoutTokens = account =>
	Object.fromEntries([
		...Object.entries(account).filter(([field]) => !TOKENS.includes(field)),
		['credentials', 'store'],
	]);

/** An account as accounts.json keeps it when there is no store to hold its tokens. */
const withTokens = account => Object.fromEntries(Object.entries(account).filter(([field]) => field !== 'credentials'));

/**
 * Writes accounts, each one's tokens into the system's credential store when it takes them and in the file, readable
 * only by its owner, when it cannot: then ender says why, once, until the reason changes. An account read without its
 * tokens keeps its place in the store as it was.
 */
export const writeAccounts = async store => {
	const accounts = {};
	let problem;

	for (const [name, account] of Object.entries(store.accounts)) {
		if (!holdsTokens(account)) {
			accounts[name] = account;

			continue;
		}

		problem ??= await keepSecret(
			secretOf(name),
			JSON.stringify(Object.fromEntries(TOKENS.map(field => [field, account[field]]))),
		);
		accounts[name] = problem ? withTokens(account) : withoutTokens(account);
	}

	const { keptInFileBecause, ...rest } = store;

	if (problem && problem !== keptInFileBecause) {
		warn(
			`ender keeps its Microsoft sign ins in ${accountsPath()}, readable only by you, because ${STORE_NAME} could not keep them: ${problem}`,
		);
	}

	await writeJson(accountsPath(), { ...rest, ...(problem ? { keptInFileBecause: problem } : {}), accounts });

	// What is left in the file is account credentials when there is no store; nobody else on the machine needs them.
	await chmod(accountsPath(), 0o600).catch(() => {});

	return store;
};

/** Accounts as accounts.json keeps them; tokens found in the file are moved into the store, when there is one. */
export const readAccounts = async () => {
	const store = await readJson(accountsPath(), { active: undefined, accounts: {} });

	if (!Object.values(store.accounts).some(holdsTokens)) return store;

	const problem = await storeProblem();

	if (problem === undefined || problem !== store.keptInFileBecause) await writeAccounts(store);

	return store;
};

/** Where Microsoft sign ins are kept: `store`, `file` with why, or `none` when no account has one. */
export const credentialsPlace = async () => {
	const { accounts, keptInFileBecause } = await readAccounts();
	const microsoft = Object.values(accounts).filter(account => kindOf(account) === 'microsoft');

	if (microsoft.length === 0) return { in: 'none' };
	if (microsoft.some(holdsTokens)) return { in: 'file', path: accountsPath(), why: keptInFileBecause };

	return { in: 'store', store: STORE_NAME };
};

/** Gives an account the tokens the store keeps for it; throws naming the account, the store and why when it cannot. */
const withStoredTokens = async account => {
	if (holdsTokens(account) || account.credentials !== 'store') return account;

	const kept = await readSecret(secretOf(account.name)).catch(error => {
		throw new Error(
			`${account.name}'s sign in is kept in ${STORE_NAME}, and could not be read (${error.message}); "ender account add" signs ${account.name} in again`,
		);
	});

	return Object.assign(account, JSON.parse(kept));
};

export const list = async () => {
	const { active, accounts } = await readAccounts();

	return Object.values(accounts).map(account => ({
		...account,
		kind: kindOf(account),
		active: account.name === active,
		...(kindOf(account) === 'microsoft' && !renewsHere(account) ? { signInOnce: true } : {}),
	}));
};

/** Sign in and keep the result under the profile name Minecraft reports. */
export const add = async ({ onPrompt, qr } = {}) => {
	const tokens = await signIn({ onPrompt, qr });
	const { clientId } = tokens;
	const minecraft = await toMinecraft(tokens.accessToken, clientId);
	const profile = await fetchProfile(minecraft.token);
	const store = await readAccounts();

	store.accounts[profile.name] = {
		kind: 'microsoft',
		name: profile.name,
		uuid: profile.id,
		clientId,
		refreshToken: tokens.refreshToken,
		token: minecraft.token,
		expiresAt: minecraft.expiresAt,
	};

	store.active ??= profile.name;

	await writeAccounts(store);

	return store.accounts[profile.name];
};

/**
 * An identity that needs no sign in. Its uuid is derived from the name the way vanilla derives it,
 * so it is the same player a bare username would have been, just one you can name and switch to.
 */
export const addOffline = async name => {
	const store = await readAccounts();

	if (store.accounts[name] !== undefined) throw new Error(`An account named "${name}" already exists`);

	return ensureOffline(name, { activate: true });
};

/** What Minecraft accepts as a player name. */
export const NAME = /^\w{3,16}$/;

const assertName = name => {
	if (!NAME.test(name ?? '')) {
		throw new Error(`"${name}" is not a usable Minecraft name (3 to 16 letters, digits or underscore).`);
	}
};

/** The account of this name, made as an offline one when there is none; `activate` makes it active if none is. */
export const ensureOffline = async (name, { activate = false } = {}) => {
	assertName(name);

	const store = await readAccounts();

	store.accounts[name] ??= { kind: 'offline', name, uuid: offlineUuid(name) };

	if (activate) store.active ??= name;

	await writeAccounts(store);

	return store.accounts[name];
};

/** Refuses a name no account has, so a typo is caught where it is typed rather than at the next launch. */
export const assertExists = async name => {
	if ((await readAccounts()).accounts[name] === undefined) {
		throw new Error(`No account named "${name}". "ender account" lists them.`);
	}
};

export const remove = async name => {
	const store = await readAccounts();

	const account = store.accounts[name];

	if (account === undefined) throw new Error(`No account named "${name}"`);

	delete store.accounts[name];

	if (account.credentials === 'store') {
		await forgetSecret(secretOf(name)).catch(error =>
			warn(`${name}'s sign in was left in ${STORE_NAME}, which would not forget it: ${error.message}`),
		);
	}

	if (store.active === name) store.active = Object.keys(store.accounts)[0];

	await writeAccounts(store);
};

export const use = async name => {
	const store = await readAccounts();

	if (store.accounts[name] === undefined) throw new Error(`No account named "${name}"`);

	store.active = name;

	await writeAccounts(store);
};

/** Walk a Microsoft account's tokens forward from its refresh token, keeping what each step returns. */
const renew = async account => {
	const tokens = await refresh({
		refreshToken: account.refreshToken,
		clientId: account.clientId,
		scope: account.scope,
	});
	const minecraft = await toMinecraft(tokens.accessToken, account.clientId);

	return Object.assign(account, {
		refreshToken: tokens.refreshToken,
		token: minecraft.token,
		expiresAt: minecraft.expiresAt,
	});
};

/**
 * The Microsoft accounts Prism signed in, each signed in once more through ender's own app: Prism's tokens answer to
 * Prism's app registration, whose credentials are Prism's to use, not ender's. Each sign in is kept under the profile
 * Minecraft reports, in place of an offline stand-in of that name, and Prism's active account becomes the active one.
 * Nothing of Prism's is kept but the names, to ask for.
 */
export const importPrism = async (file, { signInOnce = add, asking = () => {} } = {}) => {
	const prism = await readJson(file, undefined);

	if (prism === undefined) throw new Error(`No Prism accounts at ${file}`);

	const results = [];

	for (const entry of prism.accounts ?? []) {
		const name = entry.profile?.name;

		if (entry.type !== 'MSA' || !name) continue;

		asking(name);

		try {
			const account = await signInOnce();

			if (entry.active) await use(account.name);

			results.push({ name, signedIn: account.name });
		} catch (error) {
			results.push({ name, error: error.message });
		}
	}

	return results;
};

/**
 * Whether ender renews an account's sign in: only one made through its own app. One taken over from Prism, or made
 * before ender had an app of its own, answers to another launcher's registration, which is not ender's to use.
 */
export const renewsHere = account => account.clientId === CLIENT_ID;

/**
 * The account an instance plays as, with its Minecraft token renewed if it has gone stale.
 * Renewal walks the whole chain again, because a Minecraft token is minted from an Xbox token
 * which is minted from a Microsoft one; only the last of those is long lived.
 */
export const resolveAccount = async wanted => {
	const store = await readAccounts();
	const name = wanted ?? store.active;

	if (name === undefined) return undefined;

	const account = store.accounts[name];

	if (account === undefined) throw new Error(`No account named "${name}". "ender account" lists them.`);

	// An offline identity has nothing to renew; it is a name and the uuid that follows from it.
	if (kindOf(account) === 'offline') return account;

	await withStoredTokens(account);

	if (account.expiresAt > Date.now() + FRESH_FOR) return account;

	if (!renewsHere(account)) {
		throw new Error(
			`${account.name} was signed in through another launcher's app, as one taken over from Prism was, and ender renews a sign in only through its own: sign in once with "ender account add", and ${account.name} is kept as it was`,
		);
	}

	detail('auth', `renewing ${account.name}`);

	await renew(account);
	await writeAccounts(store);

	return account;
};

export const asProfile = account =>
	kindOf(account) === 'offline'
		? { ...offlineProfile(account.name), online: false }
		: {
				name: account.name,
				uuid: account.uuid,
				accessToken: account.token,
				userType: 'msa',
				xuid: account.xuid ?? '0',
				clientId: account.clientId ?? '0',
				online: true,
			};
