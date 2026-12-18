import * as instances from '../instance';
import { applyUndo, planUndo } from '../instance/undo';
import { done, fail, info, paint, plural, step, warn } from '../out';
import { AlreadyRunning, claimLaunch } from '../running';
import { changeLines, keySpelling, localTime } from './crash';
import { targetInstance } from './context';

const describe = undoing =>
	undoing.length === 1
		? `"${undoing[0].cause}" of ${localTime(undoing[0].at)}`
		: `the newest ${undoing.length} changes, back to before "${undoing[0].cause}" of ${localTime(undoing[0].at)}`;

const missingLine = ({ key, version, reason }) => `${keySpelling(key)} ${version ?? ''}: ${reason}`;

/**
 * ender undo [name] [--to n] [--check] [--json]: an instance's mods put back as they were before its newest change, or
 * its newest n, from the jars ender kept, so offline too. The undo is a change of its own: undoing again redoes.
 */
export const undo = async ({ positionals, flags }) => {
	const { manifest } = await targetInstance(flags.instance ?? positionals[0]);
	const steps = flags.to === undefined ? 1 : Number(flags.to);

	if (!Number.isInteger(steps) || steps < 1) throw new Error('--to takes how many changes to step back, 1 or more');

	const lock = await instances.readLock(manifest.name);
	const plan = await planUndo(manifest, lock, steps);
	const shown = ({ state, ...rest }) => rest;

	if (flags.check) {
		if (flags.json) {
			console.log(JSON.stringify({ ...shown(plan), applied: false }, undefined, '\t'));
		} else {
			step(`Undoing ${describe(plan.undoing)} on ${manifest.name} would:`);
			if (plan.moved) info(`  move Minecraft ${plan.moved.from} -> ${plan.moved.to}`);
			for (const line of changeLines(plan.changes)) info(`  ${line}`);
			for (const { key, from } of plan.restoring) {
				if (from !== 'installed')
					info(paint.dim(`  ${keySpelling(key)} from ${from === 'kept' ? 'the jar ender kept' : from}`));
			}
			for (const item of plan.missing) fail(`  could not put back ${missingLine(item)}`);
		}

		return plan.missing.length > 0 ? 1 : 0;
	}

	const release = await claimLaunch(manifest.name, manifest.gameDir).catch(error => {
		if (!(error instanceof AlreadyRunning)) throw error;

		throw new Error(`${manifest.name} is starting or open; close it before ender undo changes its mods`, {
			cause: error,
		});
	});
	let missing;

	try {
		({ missing } = await applyUndo(manifest, lock, plan, {
			cause: steps === 1 ? 'ender undo' : `ender undo --to ${steps}`,
			onFetching: fetching =>
				flags.json || step(`Fetching ${plural(fetching.length, 'jar')} ender did not keep, from their sources`),
		}));
	} finally {
		await release();
	}

	if (flags.json) {
		console.log(JSON.stringify({ ...shown(plan), missing, applied: true }, undefined, '\t'));

		return missing.length > 0 ? 1 : 0;
	}

	step(`Undid ${describe(plan.undoing)} on ${manifest.name}`);
	if (plan.moved) info(`  Minecraft ${paint.dim(plan.moved.from)} -> ${paint.green(plan.moved.to)}`);
	for (const line of changeLines(plan.changes)) info(`  ${line}`);

	if (missing.length > 0) {
		for (const item of missing) fail(`Could not put back ${missingLine(item)}`);
		warn(
			`${manifest.name} is back as it was but for ${plural(missing.length, 'mod')}; "ender sync" fetches them once their sources answer`,
		);

		return 1;
	}

	done(`${manifest.name}'s mods are as they were; "ender undo" again puts back what this undid`);

	return 0;
};
