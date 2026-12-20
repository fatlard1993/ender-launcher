import { accounts } from '../auth';
import { DEFAULT_PLAYER } from '../auth/adopt';
import { SETTING_NAMES, githubTokenPlace, readConfig, updateConfig } from '../config';
import { installations, managedRuntimes } from '../java';
import { installRuntime, isInstalled, publishedRuntimes, runtimeBinary } from '../runtime';
import { done, info, paint, warn } from '../out';
import { assertSandboxSetting, sayWhatModsReach } from '../sandbox';

const NUMERIC = new Set(['memory.min', 'memory.max']);

const BOOLEAN = new Set(['manageJava', 'prerelease', 'upgradeOnLaunch', 'reviewUpdates', 'shareCrashes']);

/** Settings that sign in as someone, which ender says where it keeps rather than printing. */
const SECRET = new Set(['githubToken']);

/** Keys that --json never prints, saying only whether one is set, and which "-" reads from stdin, out of argv's sight. */
const HIDDEN = new Set(['githubToken', 'curseforgeKey']);

/** Every setting as a program reads it: unset as null, and a key ender holds as whether it is set and where. */
const asJson = async current =>
	Object.fromEntries(
		await Promise.all(
			SETTING_NAMES.map(async name => {
				const value = current[name];

				if (!HIDDEN.has(name)) return [name, value ?? null];
				if (value === undefined) return [name, { set: false }];

				return [name, { set: true, ...(SECRET.has(name) ? { keptIn: await githubTokenPlace() } : {}) }];
			}),
		),
	);

const fromStdin = async key => {
	const read = (await new Response(Bun.stdin.stream()).text()).trim();

	if (read === '') throw new Error(`${key} was to be read from stdin, which held nothing`);

	return read;
};

const shown = async (key, value) => {
	if (value === undefined) return paint.dim('unset');
	if (SECRET.has(key)) return `kept in ${await githubTokenPlace()}`;

	return JSON.stringify(value);
};

/** Who plays is an account now; a username set the old way becomes the offline account of that name, and is used. */
const playAs = async ([name]) => {
	const { active } = await accounts.readAccounts();

	if (name === undefined) {
		info(active ?? DEFAULT_PLAYER);

		return 0;
	}

	await accounts.ensureOffline(name);
	await accounts.use(name);

	done(`Playing as ${name}, an offline account; "ender account" lists it`);

	return 0;
};

export const config = async ({ positionals, flags = {} }) => {
	const [key, ...rest] = positionals;
	const current = await readConfig();

	if (key === undefined && flags.json) {
		info(JSON.stringify(await asJson(current)));

		return 0;
	}

	if (key === undefined) {
		for (const [name, value] of Object.entries(current)) {
			info(`  ${name.padEnd(16)} ${await shown(name, value)}`);
		}

		return 0;
	}

	const [head, tail] = key.split('.');

	if (key === 'username') return playAs(rest);

	if (!(head in current)) {
		warn(`"${head}" is not a setting. "ender config" lists them.`);

		return 1;
	}

	if (rest.length === 0) {
		const value = tail ? current[head]?.[tail] : current[key];

		info(await shown(key, value));

		return 0;
	}

	const raw = rest.join(' ') === '-' && HIDDEN.has(key) ? await fromStdin(key) : rest.join(' ');

	if (raw === 'unset') {
		await updateConfig(tail ? { [head]: { ...current[head], [tail]: undefined } } : { [key]: undefined });

		done(`${key} unset`);

		return 0;
	}

	let value = raw;

	if (NUMERIC.has(key)) {
		value = Number(raw);

		// Stored unchecked, this becomes the literal flag -XmxNaNM at the next launch.
		if (!Number.isFinite(value)) throw new Error(`${key} needs a number, not "${raw}"`);
	} else if (key === 'sandbox') {
		value = assertSandboxSetting(key, raw);
	} else if (BOOLEAN.has(key)) {
		if (raw !== 'true' && raw !== 'false') throw new Error(`${key} is true or false, not "${raw}"`);

		value = raw === 'true';
	}

	await updateConfig(tail ? { [head]: { ...current[head], [tail]: value } } : { [key]: value });

	done(SECRET.has(key) ? `${key} ${await shown(key, value)}` : `${key} = ${value}`);

	if (key === 'sandbox' && value === 'off') sayWhatModsReach('every instance without a sandbox setting of its own');

	return 0;
};

export const javaList = async ({ flags }) => {
	const [found, managed, published] = await Promise.all([
		installations({ refresh: flags.refresh }),
		managedRuntimes(),
		publishedRuntimes().catch(() => ({})),
	]);

	const managedPaths = new Set(managed.map(entry => entry.path));

	info(paint.bold('Managed by ender'));

	if (managed.length === 0) info(paint.dim('  none yet; ender installs one when a version needs it'));

	for (const entry of managed) {
		const probed = found.find(candidate => candidate.path === entry.path);

		info(`  ${paint.green('*')} ${entry.component.padEnd(28)} ${probed ? `Java ${probed.major}` : ''}`);
	}

	const system = found.filter(entry => !managedPaths.has(entry.path));

	if (system.length > 0) {
		info('');
		info(paint.bold('Found on this machine'));

		for (const entry of system) info(`    ${String(entry.major).padStart(3)}  ${entry.path}`);
	}

	const installable = Object.entries(published).filter(([component]) => !managedPaths.has(runtimeBinary(component)));

	if (installable.length > 0) {
		info('');
		info(paint.bold('Available from Mojang'));

		for (const [component, build] of installable) {
			info(`    ${component.padEnd(28)} ${build.version.name}`);
		}

		info('');
		info(paint.dim('  ender java install <component>'));
	}

	return 0;
};

export const javaInstall = async ({ positionals }) => {
	const [component] = positionals;

	if (component === undefined) throw new Error('ender java install <component> :: "ender java" lists them');
	if (await isInstalled(component)) {
		done(`${component} is already installed`);

		return 0;
	}

	const path = await installRuntime(component);

	done(`${component} installed`);
	info(paint.dim(`  ${path}`));

	return 0;
};
