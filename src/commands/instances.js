import { readdir, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import { accounts } from '../auth';
import { readConfig, updateConfig } from '../config';
import * as instances from '../instance';
import { fromPrism, identifyMods } from '../instance/import';
import { packFrom } from '../instance/enderPack';
import { mrpackFrom } from '../instance/mrpack';
import { layReadme, leftOutLine, readPack, recordOverrides, unpackInto } from '../instance/pack';
import { sleepAfterFrom, wokenByFrom } from '../doorman/settings';
import { listedServers, placeServers } from '../instance/servers';
import { worldsIn } from '../instance/worlds';
import { displacedDir, entryKey, resolveAll, takeChosen } from '../mods';
import { resolveVersionId } from '../meta/mojang';
import { LOADER_SERVICES, assertKnownLoader } from '../meta/resolve';
import { done, fail, info, paint, plural, step, warn } from '../out';
import { publishPack } from '../gist';
import { fileIndexIssue } from '../indexIssues';
import { paths } from '../paths';
import { assertSandboxSetting, sayWhatModsReach } from '../sandbox';
import { hoursOf } from '../played';
import { differsFromPack, differsLines, displacedLine, playsAsPack } from '../instance/own';
import { specFor } from '../mods/spec';
import { keepManifest } from '../instance/undo';
import { parseModSpec, refineModSpec, refuseUnplaced, syncInstance, updateInstance, withoutBuildFor } from './mods';
import { fetchPack, follows, isRemote, resolveSpecs, sourceOf } from './packSource';
import { NO_INSTANCES, targetInstance } from './context';

/** Where a client can be launched straight into: its worlds, the servers it lists, and the one it joins unless told. */
const destinationsOf = async manifest =>
	manifest.type === 'client'
		? {
				worlds: await worldsIn(manifest.gameDir),
				servers: await listedServers(manifest.gameDir).catch(error => {
					warn(`${manifest.name}'s multiplayer list, servers.dat, could not be read: ${error.message}`);

					return [];
				}),
				joins: manifest.server ?? null,
			}
		: {};

const instanceSummary = async (manifest, config) => ({
	name: manifest.name,
	type: manifest.type,
	minecraft: manifest.minecraft,
	loader: manifest.loader,
	gameDir: manifest.gameDir,
	account: manifest.account,
	active: manifest.name === config.activeInstance,
	playedMs: await instances.readPlayed(manifest.name),
	...(manifest.pack ? { pack: { source: manifest.pack.source, revision: manifest.pack.revision ?? null } } : {}),
	...(await destinationsOf(manifest)),
});

export const ls = async ({ flags = {} } = {}) => {
	const [found, config] = await Promise.all([instances.list(), readConfig()]);

	if (flags.names) {
		for (const manifest of found) info(manifest.name);

		return 0;
	}

	if (flags.json) {
		info(JSON.stringify(await Promise.all(found.map(manifest => instanceSummary(manifest, config)))));

		return 0;
	}

	if (found.length === 0) {
		info(NO_INSTANCES);

		return 0;
	}

	for (const manifest of found) {
		const active = manifest.name === config.activeInstance;
		const loader = `${manifest.loader?.type ?? 'vanilla'}${manifest.loader?.version ? ` ${manifest.loader.version}` : ''}`;

		info(
			`${active ? paint.green('*') : ' '} ${paint.bold(manifest.name.padEnd(16))} ${manifest.minecraft.padEnd(10)} ${loader.padEnd(18)} ${paint.dim(`${plural(manifest.mods.length, 'mod')}, ${manifest.type}`)}`,
		);
	}

	return 0;
};

export const create = async ({ positionals, flags }) => {
	const [name, ...specs] = positionals;

	if (name === undefined) throw new Error('ender new <name> [mod...]');

	const minecraft = await resolveVersionId(flags.minecraft);
	const loaderType = assertKnownLoader({ type: flags.loader ?? 'fabric' });
	const loader = { type: loaderType };

	if (loaderType !== 'vanilla') {
		loader.version = flags.loaderVersion ?? (await LOADER_SERVICES[loaderType].latestLoader(minecraft));
	}

	const config = await readConfig();
	const mods = await Promise.all(
		specs.map(async spec => {
			const entry = await refineModSpec(parseModSpec(spec), { index: config.index });

			if (entry.path) entry.path = resolve(entry.path);

			return entry;
		}),
	);

	// Resolved before the instance exists, so a typo leaves nothing behind to clean up.
	const context = {
		minecraft,
		loader: loaderType === 'vanilla' ? undefined : loaderType,
		key: config.curseforgeKey,
		githubToken: config.githubToken,
		index: config.index,
		allowPrerelease: flags.pre ?? config.prerelease ?? false,
		buildMissing: flags.build ?? false,
	};

	if (mods.length > 0) {
		await refuseUnplaced(
			await resolveAll(mods, context, { withDependencies: false }),
			mods,
			flags,
			`ender new ${positionals.join(' ')}`,
		);
	}

	const manifest = await instances.create(name, {
		type: flags.server ? 'server' : 'client',
		minecraft,
		loader,
		mods,
		...(flags.gameDir ? { gameDir: resolve(flags.gameDir) } : {}),
	});

	done(`Created ${name} :: Minecraft ${minecraft}, ${loader.type}${loader.version ? ` ${loader.version}` : ''}`);
	info(paint.dim(`  ${manifest.gameDir}`));

	const next = (await activateIfFirst(name)) ? 'ender launch' : `ender launch ${name}`;

	if (mods.length === 0) {
		info(paint.dim(`  next: ${next}`));

		return 0;
	}

	const { failures } = await syncInstance(manifest, config, {
		withDependencies: flags.deps !== false,
		flags,
		adding: true,
	});

	if (failures.length === 0) info(paint.dim(`  next: ${next}`));

	return failures.length > 0 ? 1 : 0;
};

export const use = async ({ positionals }) => {
	const [name] = positionals;

	if (name === undefined) throw new Error('ender use <name>');
	if (!(await instances.exists(name))) throw new Error(`No instance named "${name}"`);

	await updateConfig({ activeInstance: name });

	done(`Active instance is now ${name}`);

	return 0;
};

const jarsIn = async directory =>
	(await readdir(directory).catch(() => [])).filter(file => file.endsWith('.jar')).sort();

/** How an instance differs from the pack it follows, read from its lock and its mods folder. */
const packDifference = async manifest => {
	const mods = manifest.gameDir ? instances.modsDir(manifest) : undefined;

	return differsFromPack(manifest, {
		lock: await instances.readLock(manifest.name),
		jars: mods ? await jarsIn(mods) : [],
		displaced: mods ? await jarsIn(displacedDir(mods)) : [],
	});
};

export const diff = async ({ positionals, flags }) => {
	const { manifest } = await targetInstance(flags.instance ?? positionals[0]);

	if (!manifest.pack) throw new Error(`${manifest.name} follows no pack, so there is nothing to compare it with`);

	const differs = await packDifference(manifest);

	if (flags.json) {
		info(JSON.stringify({ source: manifest.pack.source, revision: manifest.pack.revision ?? null, ...differs }));

		return 0;
	}

	if (playsAsPack(differs)) done(`${manifest.name} plays ${manifest.pack.source} as the pack has it`);
	else {
		info(`${paint.bold(manifest.name)} differs from ${manifest.pack.source}:`);

		for (const line of differsLines(differs)) info(`  ${line}`);
	}

	const displaced = displacedLine(differs);

	if (displaced) info(paint.dim(`  ${displaced}`));
	info(paint.dim(`  as of its last update; ender update --check says what the pack has changed since`));

	return 0;
};

export const info_ = async ({ positionals, flags }) => {
	const { manifest } = await targetInstance(flags.instance ?? positionals[0]);
	const lock = await instances.readLock(manifest.name);

	if (flags.json) {
		// What a page showing the instance needs besides its mods: which optional entries are on, its resource and
		// shader packs, and the pack it follows with the mods that came from it
		info(
			JSON.stringify({
				...(await instanceSummary(manifest, await readConfig())),
				mods: manifest.mods,
				installed: lock.mods,
				chosen: manifest.chosen ?? [],
				resourcepacks: manifest.resourcepacks ?? [],
				shaderpacks: manifest.shaderpacks ?? [],
				...(manifest.pack ? { pack: manifest.pack, differs: await packDifference(manifest) } : {}),
			}),
		);

		return 0;
	}

	info(`${paint.bold(manifest.name)} ${paint.dim(`(${manifest.type})`)}`);
	info(`  minecraft  ${manifest.minecraft}`);
	info(`  loader     ${manifest.loader?.type ?? 'vanilla'} ${manifest.loader?.version ?? ''}`);
	info(`  game dir   ${manifest.gameDir}`);
	info(`  mods       ${manifest.mods.length} declared, ${lock.mods.length} installed`);

	const aside = manifest.mods.filter(entry => entry.setAside);

	if (aside.length > 0) {
		info(
			`  set aside  ${aside.map(entry => specFor(entry.source, entry.id)).join(', ')}, with no build for ${manifest.minecraft}`,
		);
	}
	if (manifest.pack) {
		info(
			`  follows    ${manifest.pack.source}${manifest.pack.revision ? `, held at ${manifest.pack.revision.slice(0, 7)}` : ''}`,
		);

		for (const line of differsLines(await packDifference(manifest))) info(`    ${paint.dim('your own:')} ${line}`);
	}
	if (manifest.type === 'client') {
		const { worlds, servers } = await destinationsOf(manifest);

		info(`  played     ${plural(hoursOf(await instances.readPlayed(manifest.name)), 'hour')}`);

		for (const world of worlds) {
			info(`  world      ${world.name}${world.name === world.folder ? '' : paint.dim(` (${world.folder})`)}`);
		}
		for (const server of servers) info(`  server     ${server.name} ${paint.dim(server.address)}`);
	}

	for (const mod of lock.mods) {
		info(`    ${mod.requested ? ' ' : paint.dim('+')} ${mod.name} ${paint.dim(mod.version)}`);
	}

	return 0;
};

/** Settings kept as a number in a group of the manifest, and what the rest of the group is when it is first set. */
const NUMERIC = {
	'memory.min': { min: 512, max: 4096 },
	'memory.max': { min: 512, max: 4096 },
	'window.width': {},
	'window.height': {},
};

const SETTABLE = new Set([
	'minecraft',
	'loader',
	'loaderVersion',
	'gameDir',
	'account',
	'memory.min',
	'memory.max',
	'javaPath',
	'server',
	'window.width',
	'window.height',
	'reviewUpdates',
	'sandbox',
	'sleepAfter',
	'wokenBy',
]);

/** The loader as ender set names its parts, and where the manifest keeps each. */
const LOADER_PARTS = { loader: 'type', loaderVersion: 'version' };

/** One setting as ender set names it, where the manifest keeps it: the loader as { type, version }, a pair as a group. */
const settingIn = (manifest, name) => {
	if (name in LOADER_PARTS) return manifest.loader?.[LOADER_PARTS[name]];

	const [head, tail] = name.split('.');

	return tail ? manifest[head]?.[tail] : manifest[head];
};

/** What an instance is made of rather than how it plays, which has no unset: a value replaces it. */
const KEPT_SET = new Set(['minecraft', 'loader', 'loaderVersion', 'gameDir']);

export const set = async ({ positionals, flags }) => {
	const [key, ...rest] = positionals;
	const { manifest } = await targetInstance(flags.instance);

	if (key === undefined && flags.json) {
		info(JSON.stringify(Object.fromEntries([...SETTABLE].map(name => [name, settingIn(manifest, name) ?? null]))));

		return 0;
	}

	if (key === undefined) {
		for (const name of SETTABLE) {
			const [head, tail] = name.split('.');
			const value = tail ? manifest[head]?.[tail] : manifest[head];

			info(`  ${name.padEnd(14)} ${value === undefined ? paint.dim('unset') : JSON.stringify(value)}`);
		}

		return 0;
	}

	if (key === 'username' && rest.length > 0) {
		await accounts.ensureOffline(rest[0]);

		return set({ positionals: ['account', rest[0]], flags });
	}

	if (!SETTABLE.has(key)) throw new Error(`"${key}" is not settable. "ender set" lists what is.`);
	if (rest.length === 0) throw new Error(`ender set ${key} <value>`);

	const raw = rest.join(' ');

	if (raw === 'unset') {
		if (KEPT_SET.has(key)) throw new Error(`${key} cannot be unset, only set to another`);

		// Memory and the window are a pair: half of one is no size, so either one unset leaves both to the default
		const [group] = key.split('.');

		delete manifest[group];
		await instances.write(manifest);
		done(`${manifest.name}: ${group} unset`);

		return 0;
	}

	if (key === 'minecraft') return bump({ positionals: [raw], flags });

	if (key === 'loader') {
		const type = assertKnownLoader({ type: raw });

		manifest.loader = { type };

		if (LOADER_SERVICES[type]) manifest.loader.version = await LOADER_SERVICES[type].latestLoader(manifest.minecraft);
	} else if (key === 'loaderVersion') {
		manifest.loader = { ...manifest.loader, version: raw };
	} else if (key === 'account') {
		if (raw !== 'none') await accounts.assertExists(raw);

		manifest.account = raw === 'none' ? undefined : raw;
	} else if (key === 'gameDir') {
		manifest.gameDir = resolve(raw);
	} else if (key === 'reviewUpdates') {
		if (raw !== 'true' && raw !== 'false') throw new Error('reviewUpdates is true or false');

		manifest.reviewUpdates = raw === 'true';
	} else if (key === 'sandbox') {
		manifest.sandbox = assertSandboxSetting(key, raw);
	} else if (key === 'sleepAfter' || key === 'wokenBy') {
		if (manifest.type !== 'server') throw new Error(`${manifest.name} is a client instance; ${key} is for a server`);

		manifest[key] = key === 'sleepAfter' ? sleepAfterFrom(raw) : wokenByFrom(raw);
	} else if (NUMERIC[key]) {
		const [group, field] = key.split('.');
		const value = Number(raw);

		if (!Number.isFinite(value)) throw new Error(`${key} needs a number, not "${raw}"`);

		manifest[group] = { ...(manifest[group] ?? NUMERIC[key]), [field]: value };
	} else manifest[key] = raw;

	await instances.write(manifest);

	done(`${manifest.name}: ${key} = ${key === 'sleepAfter' ? (manifest.sleepAfter ?? 'off') : raw}`);

	if (key === 'sandbox' && raw === 'off') sayWhatModsReach(manifest.name);

	return 0;
};

/**
 * Move an instance to another game version, carrying the loader and the mods with it, as one change ender undo takes
 * back. A mod with no build there stops it, unless --force, which sets that mod aside until an update finds it one. A
 * held mod is let go, as the build it is held at is for the version left.
 */
export const bump = async ({ positionals, flags }) => {
	const [wanted] = positionals;

	if (wanted === undefined) throw new Error('ender bump <minecraft-version>');

	const { manifest, config } = await targetInstance(flags.instance);
	const minecraft = await resolveVersionId(wanted);
	const was = manifest.minecraft;
	const before = structuredClone(manifest);

	if (manifest.mods.length > 0) {
		step(`Asking where ${manifest.name}'s ${plural(manifest.mods.length, 'mod')} come from for builds on ${minecraft}`);
	}

	const missing = manifest.mods.length > 0 ? await withoutBuildFor(manifest, config, minecraft) : [];
	const lacking = new Map(missing.map(item => [item.key, item]));
	const settingAside = manifest.mods.filter(entry => lacking.has(entryKey(entry)) && !entry.setAside);
	const comingBack = manifest.mods.filter(entry => entry.setAside && !lacking.has(entryKey(entry)));

	if (settingAside.length > 0 && !flags.force) {
		fail(
			`${manifest.name} stays on ${was}: ${settingAside.length} of its ${plural(manifest.mods.length, 'mod')} have no build for ${minecraft}`,
		);

		for (const entry of settingAside) {
			const { spec, reason } = lacking.get(entryKey(entry));

			info(`  ${paint.cyan(spec)} ${paint.dim(reason)}`);
		}

		info(
			paint.dim(
				`  "ender bump ${minecraft} --force" moves it and sets them aside until an update finds them builds; "ender undo" takes it back`,
			),
		);

		return 1;
	}

	if (flags.check) {
		for (const entry of settingAside) info(`  would set aside ${paint.cyan(lacking.get(entryKey(entry)).spec)}`);

		done(
			settingAside.length > 0
				? `${manifest.name} would move to ${minecraft} with ${plural(settingAside.length, 'mod')} set aside`
				: `Every mod of ${manifest.name} has a build for ${minecraft}`,
		);

		return 0;
	}

	for (const entry of settingAside) entry.setAside = true;
	for (const entry of comingBack) delete entry.setAside;

	const held = manifest.mods.filter(entry => entry.hold);

	for (const entry of held) {
		info(`  ${specFor(entry.source, entry.id)} is no longer held at ${entry.version}, which is for Minecraft ${was}`);
		delete entry.hold;
		delete entry.version;
	}

	manifest.minecraft = minecraft;

	if (LOADER_SERVICES[manifest.loader?.type]) {
		manifest.loader = {
			...manifest.loader,
			version: flags.loaderVersion ?? (await LOADER_SERVICES[manifest.loader.type].latestLoader(minecraft)),
		};
	} else if (flags.loaderVersion) {
		manifest.loader = { ...manifest.loader, version: flags.loaderVersion };
	}

	await keepManifest(before, { unlessKept: true });
	await instances.write(manifest);

	done(
		`${manifest.name}: ${was} -> ${minecraft}${manifest.loader?.version ? `, loader ${manifest.loader.version}` : ''}`,
	);

	for (const entry of settingAside) {
		warn(
			`set aside, with no build for ${minecraft}: ${lacking.get(entryKey(entry)).spec}; an update brings it back once it has one`,
		);
	}

	for (const entry of comingBack)
		info(`  ${specFor(entry.source, entry.id)} has a build for ${minecraft}, so it is back`);

	let result;

	try {
		result = await updateInstance(manifest, config, { flags });
	} catch (error) {
		await instances.write(before);

		throw new Error(`${error.message}; ${manifest.name} stays on Minecraft ${was}`, { cause: error });
	}

	if (result.failures.length > 0) {
		warn(`${manifest.name} is on ${minecraft}, but ${plural(result.failures.length, 'mod')} did not move with it`);

		return 1;
	}

	done(`${manifest.name} and its mods are on ${minecraft}; "ender undo" takes it back to ${was}`);

	return 0;
};

export const clone = async ({ positionals, flags }) => {
	const [source, destination] = positionals;

	if (source === undefined || destination === undefined) throw new Error('ender clone <source> <new-name>');

	const original = await instances.read(source);

	const { gist, ...rest } = original;
	const copy = await instances.create(destination, {
		...rest,
		name: destination,
		gameDir: flags.gameDir ? resolve(flags.gameDir) : undefined,
		mods: structuredClone(original.mods),
	});

	done(`Cloned ${source} -> ${destination}`);
	info(paint.dim(`  ${copy.gameDir}`));
	info(paint.dim('  run "ender sync -i ' + destination + '" to install its mods'));

	return 0;
};

/** Deleting takes the instance by name: the active one is never deleted for being the one in hand. */
export const remove = async ({ positionals, flags }) => {
	const name = flags.instance ?? positionals[0];

	if (name === undefined) throw new Error('ender delete <name> [--purge] [--yes]');

	const manifest = await instances.read(name);

	if (!flags.yes) {
		warn(`This removes the instance "${name}".`);
		info(
			flags.purge
				? `  Its game directory ${manifest.gameDir} goes too, worlds and all.`
				: `  Its game directory ${manifest.gameDir} is kept, moved to ${paths.kept} if it is inside the instance.`,
		);
		info('  Pass --yes to go ahead.');

		return 1;
	}

	const { kept } = await instances.remove(name, { purgeGameDir: flags.purge });

	if ((await readConfig()).activeInstance === name) await updateConfig({ activeInstance: undefined });

	done(`Removed ${name}`);

	if (kept) info(`  Its game directory, worlds included, is kept at ${kept}; ender kept lists what is kept`);

	return 0;
};

const reportUnmanaged = (unmatched, gameDir) => {
	if (unmatched.length === 0) return;

	info('');
	warn(`${plural(unmatched.length, 'jar')} could not be identified and stay unmanaged:`);

	for (const file of unmatched) info(`    ${file}`);

	info(paint.dim('  They keep working. To have ender manage one, add it by path:'));
	info(paint.dim(`    ender add ${join(gameDir, 'mods', unmatched[0])}`));
};

/** Makes the first instance the active one; true when this one is now active. */
const activateIfFirst = async name => {
	const { activeInstance } = await readConfig();

	if (activeInstance === undefined) await updateConfig({ activeInstance: name });

	return activeInstance === undefined || activeInstance === name;
};

const importPack = async (path, flags, target = path) => {
	const side = flags.server ? 'server' : 'client';
	const pack = await readPack(path, {
		name: flags.name,
		minecraft: flags.minecraft,
		loader: flags.loader ? { type: flags.loader } : undefined,
		side,
	});

	assertKnownLoader(pack.manifest.loader);

	if (flags.name === undefined) pack.manifest.name = instances.instanceNameOf(pack.manifest.name);

	if (await instances.exists(pack.manifest.name))
		throw new Error(`An instance named "${pack.manifest.name}" already exists`);

	// A pack may name a loader without pinning it; the instance should still say which one it got.
	if (LOADER_SERVICES[pack.manifest.loader.type] && !pack.manifest.loader.version) {
		pack.manifest.loader.version = await LOADER_SERVICES[pack.manifest.loader.type].latestLoader(
			pack.manifest.minecraft,
		);
	}

	if (pack.specs) pack.manifest.mods = await resolveSpecs(pack.specs, await readConfig());

	takeChosen(pack.manifest);

	const manifest = await instances.create(pack.manifest.name, {
		...pack.manifest,
		type: side,
		...(follows(pack.kind, target)
			? {
					pack: {
						source: sourceOf(target),
						mods: pack.manifest.mods.map(entryKey),
						...Object.fromEntries(Object.entries(pack.about ?? {}).filter(([, value]) => value !== undefined)),
					},
				}
			: {}),
		// The memory a pack asks for, as the most the game may take; the least stays this machine's own
		...(pack.about?.memory ? { memory: { min: (await readConfig()).memory?.min ?? 512, max: pack.about.memory } } : {}),
		...(flags.gameDir ? { gameDir: resolve(flags.gameDir) } : {}),
	});

	const written = await unpackInto(path, pack, manifest.gameDir);

	if ((await layReadme(path, manifest.gameDir)).laid && manifest.pack) {
		manifest.pack.readme = true;
		await instances.write(manifest);
	}
	const left = leftOutLine(pack.leftOut ?? []);

	if (left) info(paint.dim(`  ${left}`));

	// What each file was as the pack laid it down, so an update can tell the pack's copy from a player's edit
	if (follows(pack.kind, target) && written.length > 0) {
		await instances.writeLock(manifest.name, {
			...(await instances.readLock(manifest.name)),
			overrides: await recordOverrides(manifest.gameDir, written),
		});
	}

	if (pack.servers?.length > 0) {
		const { added } = await placeServers(manifest.gameDir, pack.servers);

		manifest.pack.servers = pack.servers.map(server => server.address);
		if (added.length > 0) info(paint.dim(`  ${plural(added.length, 'server')} added to the multiplayer list`));
	}

	// Whatever the pack carried as loose files is asked about by hash, the same way an imported
	// Prism instance is, so a bundled jar that is really a published mod becomes updatable.
	const { entries, unmatched } = await identifyMods(instances.modsDir(manifest));
	const known = new Set(manifest.mods.map(entryKey));

	for (const entry of entries) {
		if (!known.has(entryKey(entry))) manifest.mods.push(entry);
	}

	await instances.write(manifest);

	done(
		`Imported ${manifest.name} :: Minecraft ${manifest.minecraft}, ${manifest.loader.type} ${manifest.loader.version ?? ''}`,
	);

	const byline = [
		pack.about?.version && `version ${pack.about.version}`,
		pack.about?.author && `by ${pack.about.author}`,
	]
		.filter(Boolean)
		.join(', ');

	if (byline) info(paint.dim(`  ${byline}`));
	if (pack.summary) info(paint.dim(`  ${pack.summary}`));

	info(paint.dim(`  game dir  ${manifest.gameDir}`));
	info(paint.dim(`  ${plural(written.length, 'file')} unpacked, ${plural(manifest.mods.length, 'mod')} declared`));

	reportUnmanaged(unmatched, manifest.gameDir);
	await activateIfFirst(manifest.name);

	if (!flags.sync) {
		info('');
		info(paint.dim(`  ender sync -i ${manifest.name}   to fetch what the pack references`));

		return 0;
	}

	step(`Syncing mods for ${manifest.name}`);

	const { failures } = await syncInstance(manifest, await readConfig(), { withDependencies: true });

	return failures.length > 0 ? 1 : 0;
};

const importPrismInstance = async (directory, flags) => {
	if (flags.server) throw new Error('A Prism instance is a client; ender new <name> --server makes a server');

	step(`Reading ${directory}`);

	const { manifest, unmatched } = await fromPrism(directory, { name: flags.name });

	if (flags.name === undefined) manifest.name = instances.instanceNameOf(manifest.name);

	await instances.create(manifest.name, manifest);

	done(
		`Imported ${manifest.name} :: Minecraft ${manifest.minecraft}, ${manifest.loader.type} ${manifest.loader.version ?? ''}`,
	);
	info(paint.dim(`  game dir  ${manifest.gameDir}`));
	info(paint.dim(`  ${plural(manifest.mods.length, 'mod')} identified on Modrinth`));

	reportUnmanaged(unmatched, manifest.gameDir);

	await activateIfFirst(manifest.name);

	return 0;
};

/** What import takes, as its usage names it. */
export const IMPORTABLE =
	'prism-instance-dir | pack.mrpack | pack.zip | ender.pack.json | packwiz | minecraftinstance.json | link | gh:owner/repo | gist';

/** A Prism instance directory, or a modpack in any of the shapes people actually hand around. */
export const importAny = async ({ positionals, flags }) => {
	const [target] = positionals;

	if (target === undefined) throw new Error(`ender import <${IMPORTABLE}>`);

	if (isRemote(target)) return importPack(await fetchPack(target), flags, target);

	const path = resolve(target);
	const info_ = await stat(path).catch(() => undefined);

	if (info_ === undefined) throw new Error(`No such file or directory: ${target}`);

	return info_.isDirectory() ? importPrismInstance(path, flags) : importPack(path, flags, path);
};

const UNSHAREABLE = { local: 'a jar on this disk', url: 'a link', gradle: 'a build from source on this disk' };

/**
 * An instance's chosen mods as an ender pack, to stdout or a file. What they need is left for install to resolve, and
 * a mod only this machine can reach is named as left out.
 */
export const exportPack = async ({ positionals, flags }) => {
	const { manifest } = await targetInstance(flags.instance ?? positionals[0]);
	const only = ['new', 'list'].filter(flag => flags[flag]);

	if (only.length > 0 && !flags.gist)
		throw new Error(`--${only[0]} goes with --gist: ender export --gist --${only[0]}`);

	if (flags.mrpack) {
		if (flags.gist) throw new Error('--mrpack writes a file; a gist holds an ender pack: ender export --gist');

		const { archive, index, left, outside } = await mrpackFrom({
			manifest,
			lock: await instances.readLock(manifest.name),
			version: flags.version,
		});
		const out = resolve(flags.out ?? `${manifest.name}.mrpack`);

		for (const file of left) warn(`${file} came from this machine, not a link, so it is not in the pack`);
		if (outside.length > 0) {
			warn(
				`${plural(outside.length, 'file')} ${outside.length === 1 ? 'is' : 'are'} linked from outside Modrinth, GitHub and GitLab, which Modrinth does not host and some launchers refuse: ${outside.join(', ')}`,
			);
		}

		await Bun.write(out, archive);
		done(`Wrote ${manifest.name} as a Modrinth pack of ${plural(index.files.length, 'file')} to ${out}`);
		if (index.files.length === 0)
			info(paint.dim(`  ender sync -i ${manifest.name} first: a Modrinth pack lists what is installed`));

		return 0;
	}

	const { pack, left } = packFrom(manifest, {
		servers: flags.servers ? await listedServers(manifest.gameDir) : [],
		pinLoader: flags['pin-loader'] ?? false,
		version: flags.version,
		author: flags.author,
	});
	const text = `${JSON.stringify(pack, null, '\t')}\n`;

	for (const entry of left) {
		warn(
			`${entry.path ?? entry.url ?? entry.id} is ${UNSHAREABLE[entry.source] ?? entry.source}, so it is not in the pack`,
		);
	}

	if (flags.gist) {
		if (!flags.json) step(`Publishing ${manifest.name} as a gist`);

		const published = await publishPack(pack, { id: flags.new ? undefined : manifest.gist });

		if (published.id !== manifest.gist) await instances.write({ ...manifest, gist: published.id });

		const listing = flags.list ? await fileIndexIssue('pack', published.url) : undefined;

		if (flags.json) {
			info(
				JSON.stringify({
					...published,
					...(listing ? { listing: listing.url } : {}),
					left: left.map(entry => entry.path ?? entry.url ?? entry.id),
				}),
			);

			return 0;
		}

		done(
			`${published.updated ? 'Updated' : 'Published'} ${manifest.name} as a pack of ${plural(pack.mods.length, 'mod')}: ${published.url}`,
		);
		info(paint.dim(`  ${published.line}   installs it anywhere`));
		if (published.invite) {
			info(paint.dim(`  ${published.invite}   invites someone new: what ender is, its download, and that line`));
		}

		if (listing?.before) info(paint.dim(`  ${listing.url}   asked the index to list it before`));
		else if (listing) info(paint.dim(`  ${listing.url}   asks the index to list it, which takes a few minutes`));
		else if (!published.updated) {
			info(paint.dim(`  ender export ${manifest.name} --gist --list   lists it on the index, as your GitHub account`));
		}

		return 0;
	}

	if (!flags.out) {
		process.stdout.write(text);

		return 0;
	}

	await Bun.write(resolve(flags.out), text);
	done(`Wrote ${manifest.name} as a pack of ${plural(pack.mods.length, 'mod')} to ${flags.out}`);

	return 0;
};
