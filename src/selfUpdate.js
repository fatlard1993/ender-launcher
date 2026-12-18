import { dirname } from 'node:path';

import { version } from '../package.json';
import { KEPT_BY, latestRelease, upgrade, whoUpgrades } from './commands/upgrade';
import { detail, step, warn } from './out';
import { outsideGit } from './gitOutside';

/** Set on the launch an upgrade starts again, so the new ender does not upgrade and start again in turn. */
export const UPGRADED = 'ENDER_UPGRADED';

const git = async (directory, args) => {
	const run = Bun.spawn(['git', '-C', directory, ...args], { stdout: 'pipe', stderr: 'pipe', env: outsideGit() });
	const [out, err] = await Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text()]);

	if ((await run.exited) !== 0) throw new Error(err.trim() || `git ${args[0]} failed`);

	return out.trim();
};

const bunInstall = async directory => {
	const run = Bun.spawn([process.execPath, 'install'], { cwd: directory, stdout: 'ignore', stderr: 'pipe' });
	const err = await new Response(run.stderr).text();

	if ((await run.exited) !== 0) throw new Error(`bun install failed: ${err.trim().split('\n').at(-1)}`);
};

/**
 * A checkout brought to what its branch's remote has, only ever by fast-forward: one with commits of its own, or a
 * branch tracking nothing, is left as it is. Whether it moved.
 */
export const pullCheckout = async (directory, { run = git, install = bunInstall } = {}) => {
	const head = await run(directory, ['rev-parse', 'HEAD']);

	await run(directory, ['pull', '--ff-only', '--quiet']);

	if ((await run(directory, ['rev-parse', 'HEAD'])) === head) return false;

	await install(directory);

	return true;
};

/** A release binary replaced by the newest release, when there is a newer one. Whether it was. */
export const replaceBinary = async ({ latest = latestRelease, replace = upgrade } = {}) => {
	if ((await latest()).version === version) return false;

	await replace({ flags: {} });

	return true;
};

/**
 * This ender brought up to date before a launch, however it was installed. Whether it changed, so the launch is
 * started again on the new code. Never stops the launch: offline, or a checkout that will not fast-forward, launches
 * with the ender there is.
 */
export const upgradeBeforeLaunch = async ({
	who = whoUpgrades(),
	checkout = dirname(Bun.main),
	pull = pullCheckout,
	replace = replaceBinary,
} = {}) => {
	try {
		if (who !== 'self' && who !== 'checkout') {
			detail(KEPT_BY[who]);

			return false;
		}

		step('Checking for a newer ender');

		return who === 'checkout' ? await pull(checkout) : await replace();
	} catch (error) {
		warn(`ender could not bring itself up to date (${error.message}); launching with ${version}`);

		return false;
	}
};

/** The command that ran this ender, to run again: a checkout is Bun running its script, a release the binary alone. */
export const relaunchCommand = (argv = process.argv, execPath = process.execPath, who = whoUpgrades()) =>
	who === 'checkout' ? [execPath, ...argv.slice(1)] : [execPath, ...argv.slice(2)];

/** The same command again, on the ender just upgraded to, answering its exit code. */
export const relaunch = async (command = relaunchCommand()) => {
	const run = Bun.spawn(command, {
		stdio: ['inherit', 'inherit', 'inherit'],
		env: { ...process.env, [UPGRADED]: '1' },
	});

	return run.exited;
};
