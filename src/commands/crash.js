import { join } from 'node:path';

import { listEntries, readEntry, zipEntries } from '../archive';
import { diagnose } from '../crash';
import { MOD_FAULTS, crashAnswer, fileIndexIssue } from '../indexIssues';
import { version } from '../../package.json';
import * as instances from '../instance';
import { lockChanges, readHistory, readLastGood, readLaunches } from '../instance/history';
import { readJson } from '../json';
import { parseLeniently } from '../mods/metadata';
import { specFor } from '../mods/spec';
import { done, fail, info, paint, step, warn } from '../out';
import { paths } from '../paths';
import { redact } from '../redact';
import { settingsFor, targetInstance } from './context';

/** How much of a log is read, from its end, where a crash is. */
const LOG_TAIL = 2 * 1024 * 1024;

/**
 * The end of a file the game left, with any token in it left out: a JVM crash file holds the game's whole command
 * line, its account's token with it, and what ender says or shares is read from these.
 */
const tailOf = async path => {
	if (!path) return undefined;

	const file = Bun.file(path);

	if (!(await file.exists())) return undefined;

	return redact(await file.slice(Math.max(0, file.size - LOG_TAIL)).text());
};

/** A moment as the clock on this machine reads it, to the minute. */
export const localTime = iso => new Date(iso).toLocaleString('sv-SE').slice(0, 16);

/** A lock key as a player types it: `modrinth:sodium` as mr:sodium; a key ender has no prefix for, as it is. */
export const keySpelling = key => {
	const at = key.indexOf(':');
	const spelled = specFor(key.slice(0, at), key.slice(at + 1));

	return spelled.startsWith('undefined') ? key : spelled;
};

export const changeLines = changes => [
	...(changes.moved ? [`Minecraft ${changes.moved.from} -> ${changes.moved.to}`] : []),
	...changes.changed.map(({ key, from, to }) => `~ ${keySpelling(key)} ${from} -> ${to}`),
	...changes.added.map(({ key, version }) => `+ ${keySpelling(key)} ${version ?? ''}`.trimEnd()),
	...changes.removed.map(({ key, version }) => `- ${keySpelling(key)} ${version ?? ''}`.trimEnd()),
];

/** How much of a jar bundled inside a mod is read to list its classes. */
const NESTED_MOST = 32 * 1024 * 1024;

/** The name a jar's own Fabric or Quilt metadata gives its mod, as Quilt prints it in its errors; none for others. */
const displayNameIn = async (path, names) => {
	for (const [file, nameOf] of [
		['quilt.mod.json', json => json.quilt_loader?.metadata?.name],
		['fabric.mod.json', json => json.name],
	]) {
		if (!names.includes(file)) continue;

		const bytes = await readEntry(path, file).catch(() => undefined);
		const name = bytes && nameOf(parseLeniently(bytes.toString('utf8')) ?? {});

		if (typeof name === 'string' && name.trim()) return name.trim();
	}

	return undefined;
};

/**
 * Which installed mod holds each class and each Mixin config, by the names in its jar and in the jars it bundles, one
 * level in, where Fabric API keeps its modules, and which goes by each display name its own metadata gives: none for a
 * name two jars share. A jar that cannot be read holds nothing here.
 */
export const codeOwners = async (modsDir, lock) => {
	const classes = new Map();
	const configs = new Map();
	const named = new Map();
	const note = (names, entry) => {
		for (const name of names) {
			if (name.endsWith('.class')) classes.set(name.slice(0, -6).replaceAll('/', '.'), entry);
			else if (/mixins?[\w.-]*\.json$/i.test(name) && !name.includes('/')) configs.set(name, entry);
		}
	};

	for (const entry of lock?.mods ?? []) {
		if (!entry.filename) continue;

		const path = join(modsDir, entry.filename);
		const names = await listEntries(path).catch(() => []);

		note(names, entry);

		const name = (await displayNameIn(path, names))?.toLowerCase();

		if (name) named.set(name, named.has(name) ? undefined : entry);

		for (const inner of names.filter(name => /^META-INF\/jars\/[^/]+\.jar$/.test(name))) {
			const bytes = await readEntry(path, inner, NESTED_MOST).catch(() => undefined);

			if (bytes)
				note(
					zipEntries(bytes).map(({ name }) => name),
					entry,
				);
		}
	}

	return {
		jarOf: name => classes.get(name),
		configOf: name => configs.get(name),
		namedOf: name => named.get(name.trim().toLowerCase()),
	};
};

/** The newest launch that did not close on its own, read for why: what the diagnosis gives, with the launch itself. */
export const diagnoseNewest = async (manifest, config, { quiet = false } = {}) => {
	const launch = (await readLaunches(manifest.name)).findLast(record => record.code !== 0);

	if (!launch) return undefined;

	const lock = await instances.readLock(manifest.name);
	const lastGood = await readLastGood(manifest.name);
	if (!quiet) step(`Reading which of ${manifest.name}'s ${lock.mods.length} jars hold the code in the crash`);

	const owners = await codeOwners(instances.modsDir(manifest), lock);
	const diagnosis = diagnose({
		...owners,
		texts: {
			crashReport: await tailOf(launch.crashReport),
			jvmCrash: await tailOf(launch.jvmCrash),
			log: await tailOf(launch.log ?? join(manifest.gameDir, 'logs', 'latest.log')),
		},
		lock,
		idsByChecksum: await readJson(join(paths.cache, 'mod-ids.json'), {}),
		changes: lastGood ? lockChanges(lastGood, lock) : undefined,
		ending: launch,
		memoryMax: settingsFor(manifest, config).memory?.max ?? 4096,
	});

	return { launch, lastGood: lastGood?.at, ...diagnosis };
};

const sayFinding = finding => {
	info(`  ${finding.said}`);

	for (const mod of finding.mods) {
		const name = mod.spec ?? mod.key ?? mod.modId;
		const was = mod.was === undefined ? '' : `, was ${mod.was} at the last good launch`;
		const how =
			{
				stack: `, whose code is in the crash${mod.inClass ? ` (${mod.inClass})` : ''}`,
				'mixin config': ', by its Mixin config',
			}[mod.by] ?? '';

		info(paint.dim(`    ${name}${mod.version ? ` ${mod.version}` : ''}${was}${how}`));
	}

	for (const command of finding.fix) info(`    ${paint.cyan(command)}`);
};

/** The finding of a diagnosis worth telling the index of: the first that is a mod's own fault and blamed one ender installed. */
const sharedFinding = diagnosis =>
	diagnosis?.findings.find(finding => MOD_FAULTS.has(finding.rule) && finding.mods.some(mod => mod.key && mod.version));

/** A diagnosis as ender crash --json prints it: with whether --share would tell the index of it. */
export const diagnosisJson = diagnosis =>
	diagnosis
		? { ...diagnosis, shareable: sharedFinding(diagnosis) !== undefined }
		: { launch: null, findings: [], shareable: false };

/**
 * Tells the index of a crash, as the GitHub account ender signs in with, in a public issue: the rule, the mods blamed
 * and the game, which crashAnswer limits it to. Answers the issue filed, or undefined when no mod was blamed.
 */
export const shareCrash = async (manifest, diagnosis, { file = fileIndexIssue } = {}) => {
	const finding = sharedFinding(diagnosis);
	const answer =
		finding && crashAnswer({ finding, minecraft: manifest.minecraft, loader: manifest.loader, ender: version });

	if (!answer) return undefined;

	return { answer, filed: await file('crash', answer) };
};

const saySharing = async (manifest, diagnosis, file) => {
	const shared = await shareCrash(manifest, diagnosis, { file });

	if (!shared) {
		info(paint.dim('  It is not the fault of a mod ender installed, so there is nothing to tell the index'));

		return;
	}

	done(
		shared.filed.before
			? `Told the index of this crash before: ${shared.filed.url}`
			: `Told the index, as your GitHub account, in a public issue: ${shared.filed.url}`,
	);

	for (const line of shared.answer.Mods.split('\n')) info(paint.dim(`  ${line}`));
};

/** The top finding of the newest crash, said after the crash line itself, so a crash ends with what to do. */
export const sayWhyItCrashed = async (manifest, config, { file = fileIndexIssue } = {}) => {
	const diagnosis = await diagnoseNewest(manifest, config);
	const [top] = diagnosis?.findings ?? [];

	if (top) sayFinding(top);

	info(paint.dim(`  "ender crash ${manifest.name}" reads all it left behind, and what changed since it last worked`));

	if (config.shareCrashes) {
		await saySharing(manifest, diagnosis, file).catch(error =>
			warn(`The index was not told of this crash: ${error.message}`),
		);
	} else if (sharedFinding(diagnosis)) {
		info(
			paint.dim(
				`  "ender crash ${manifest.name} --share" tells the index which mod crashed, so its page can say so; "ender config shareCrashes true" tells it of each`,
			),
		);
	}
};

/** ender crash [name]: why the newest launch that crashed did, what changed since the last that worked, and what to run. */
export const crash = async ({ positionals, flags }, { file = fileIndexIssue } = {}) => {
	const { manifest, config } = await targetInstance(flags.instance ?? positionals[0]);
	const diagnosis = await diagnoseNewest(manifest, config, { quiet: flags.json });

	if (flags.share) {
		if (!diagnosis)
			throw new Error(`No launch of ${manifest.name} that ender recorded has crashed, so there is nothing to share`);

		const shared = await shareCrash(manifest, diagnosis, { file });

		if (flags.json) {
			console.log(JSON.stringify(shared ?? { filed: null }, undefined, '\t'));

			return 0;
		}

		if (!shared) {
			fail(
				`${manifest.name}'s crash is not the fault of a mod ender installed, so there is nothing to tell the index: only crashes in a mod's own code or build are told`,
			);

			return 1;
		}

		done(
			shared.filed.before
				? `Told the index of this crash before: ${shared.filed.url}`
				: `Told the index, as your GitHub account, in a public issue: ${shared.filed.url}`,
		);

		return 0;
	}

	if (flags.json) {
		console.log(JSON.stringify(diagnosisJson(diagnosis), undefined, '\t'));

		return 0;
	}

	if (!diagnosis) {
		done(`No launch of ${manifest.name} that ender recorded has crashed`);

		return 0;
	}

	const { launch, findings, changes, lastGood } = diagnosis;

	step(
		`${manifest.name} ended with exit ${launch.code}${launch.signal ? ` (${launch.signal})` : ''} at ${localTime(launch.ended)}`,
	);

	for (const [label, path] of [
		['crash report', launch.crashReport],
		['java report', launch.jvmCrash],
		['log', launch.log],
	]) {
		if (path) info(paint.dim(`  ${label.padEnd(12)} ${path}`));
	}

	if (findings.length === 0) info('  ender knows none of the messages in what it left behind');

	for (const finding of findings) sayFinding(finding);

	if (!changes) {
		info(paint.dim(`  ${manifest.name} has not closed on its own since ender began noting it, so nothing to compare`));
	} else if (changeLines(changes).length === 0) {
		info(paint.dim(`  Its mods are as they were when it last closed on its own, ${localTime(lastGood)}`));
	} else {
		info(`  Changed since it last closed on its own, ${localTime(lastGood)}:`);

		for (const line of changeLines(changes)) info(`    ${line}`);

		if (manifest.pack) info(paint.dim(`    "ender history ${manifest.name}" shows each pack revision it took`));
	}

	return 0;
};

/** ender history [name]: every sync that changed an instance's mods, newest first. */
export const history = async ({ positionals, flags }) => {
	const { manifest } = await targetInstance(flags.instance ?? positionals[0]);
	const entries = await readHistory(manifest.name);

	if (flags.json) {
		console.log(JSON.stringify(entries, undefined, '\t'));

		return 0;
	}

	if (entries.length === 0) {
		done(`No sync has changed ${manifest.name}'s mods since ender began noting them`);

		return 0;
	}

	const shown = flags.all ? entries : entries.slice(-20);

	for (const entry of shown.toReversed()) {
		const pack = entry.pack?.version ? paint.dim(` pack ${entry.pack.version}`) : '';

		info(`${paint.bold(localTime(entry.at))} ${entry.cause}${pack}`);

		for (const line of changeLines(entry)) info(`  ${line}`);
	}

	if (shown.length < entries.length) info(paint.dim(`  ${entries.length - shown.length} earlier; --all shows them`));

	return 0;
};
