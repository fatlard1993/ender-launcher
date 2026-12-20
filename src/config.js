import { sayIfNewer } from './format';
import { paths } from './paths';
import { OWNER_ONLY, readJson, writeJson } from './json';
import { warn } from './out';
import { STORE_NAME, forgetSecret, keepSecret, readSecret, storeProblem } from './secrets';

/**
 * The version of config.json's shape, kept in it. Fields are added without raising it; it goes up only for a change an
 * older ender would misread. A config that names none is from ender 0.3 or before.
 */
export const CONFIG_FORMAT = 1;

const defaults = {
	format: CONFIG_FORMAT,
	activeInstance: undefined,
	curseforgeKey: undefined,
	githubToken: undefined,
	index: undefined,
	javaPath: undefined,
	memory: { min: 512, max: 4096 },
	manageJava: true,
	prerelease: false,
	upgradeOnLaunch: false,
	reviewUpdates: false,
	shareCrashes: false,
	sandbox: undefined,
};

/** The settings ender config changes, as a page lists them: everything kept but the file's format. */
export const SETTING_NAMES = Object.keys(defaults).filter(name => name !== 'format');

/** A config from ender 0.3 or before, as this ender keeps one: the repositories allowed to build were a list. */
const upgraded = saved =>
	saved.format === undefined && Array.isArray(saved.builds)
		? { ...saved, builds: Object.fromEntries(saved.builds.map(key => [key, {}])) }
		: saved;

const GITHUB_TOKEN = 'GitHub token';

/** What config.json keeps of the GitHub token, apart from every other setting. */
const TOKEN_FIELDS = ['githubToken', 'githubTokenIn', 'githubTokenKeptInFileBecause'];

const settingsOnly = saved => Object.fromEntries(Object.entries(saved).filter(([key]) => !TOKEN_FIELDS.includes(key)));

const tokenFields = saved => Object.fromEntries(Object.entries(saved).filter(([key]) => TOKEN_FIELDS.includes(key)));

/** Writes config.json, owner-only while it holds a GitHub token, as it does when there is no store to hold it. */
const writeSaved = async saved => {
	await writeJson(paths.config, saved, saved.githubToken === undefined ? {} : { mode: OWNER_ONLY });
};

const readSaved = async () => {
	const { clientId, ...saved } = await readJson(paths.config, {});

	return saved;
};

/** The token this process last kept or read, by config folder, so each read of the config is not a read of the store. */
const remembered = new Map();

/**
 * Keeps `token` in the system's credential store, or in config.json when the store cannot take it, saying why once,
 * until the reason changes; answers what config.json keeps of it.
 */
const placed = async (token, { githubTokenKeptInFileBecause: said } = {}) => {
	const problem = await keepSecret(GITHUB_TOKEN, token);

	if (problem === undefined) {
		remembered.set(paths.config, token);

		return { githubTokenIn: 'store' };
	}

	if (problem !== said) {
		warn(
			`ender keeps its GitHub token in ${paths.config}, readable only by you, because ${STORE_NAME} could not keep it: ${problem}`,
		);
	}

	return { githubToken: token, githubTokenKeptInFileBecause: problem };
};

let unreadSaid = false;

const tokenOf = async saved => {
	if (saved.githubToken !== undefined) return saved.githubToken;
	if (saved.githubTokenIn !== 'store') return undefined;
	if (remembered.has(paths.config)) return remembered.get(paths.config);

	try {
		const token = await readSecret(GITHUB_TOKEN);

		remembered.set(paths.config, token);

		return token;
	} catch (error) {
		if (!unreadSaid) warn(`ender goes without its GitHub token, kept in ${STORE_NAME}: ${error.message}`);

		unreadSaid = true;

		return undefined;
	}
};

/** Where the GitHub token is kept, by the name ender says it by; undefined when there is none. */
export const githubTokenPlace = async () => {
	const saved = await readSaved();

	if (saved.githubTokenIn === 'store') return STORE_NAME;

	return saved.githubToken === undefined ? undefined : paths.config;
};

/** config.json with a GitHub token it holds moved into the store, when there is one. */
const migrated = async saved => {
	if (saved.githubToken === undefined) return saved;

	const problem = await storeProblem();

	if (problem !== undefined && problem === saved.githubTokenKeptInFileBecause) return saved;

	const moved = { ...settingsOnly(saved), ...(await placed(saved.githubToken, saved)) };

	await writeSaved(moved);

	return moved;
};

export const readConfig = async () => {
	const saved = await migrated(await readSaved());

	sayIfNewer({ file: 'config.json', kind: 'config', format: saved.format, reads: CONFIG_FORMAT });

	return { ...defaults, ...upgraded(settingsOnly(saved)), githubToken: await tokenOf(saved) };
};

/** Changes settings; a GitHub token among them goes into the store, and one unset is taken out of it. */
export const updateConfig = async changes => {
	const { githubToken, ...current } = await readConfig();
	const saved = await readSaved();
	const settings = settingsOnly({ ...current, ...changes });

	if (!('githubToken' in changes)) {
		await writeSaved({ ...settings, ...tokenFields(saved) });

		return { ...settings, githubToken };
	}

	if (changes.githubToken === undefined) {
		remembered.delete(paths.config);

		if (saved.githubTokenIn === 'store') {
			await forgetSecret(GITHUB_TOKEN).catch(error =>
				warn(`The GitHub token was left in ${STORE_NAME}, which would not forget it: ${error.message}`),
			);
		}

		await writeSaved(settings);

		return { ...settings, githubToken: undefined };
	}

	await writeSaved({ ...settings, ...(await placed(changes.githubToken, saved)) });

	return { ...settings, githubToken: changes.githubToken };
};
