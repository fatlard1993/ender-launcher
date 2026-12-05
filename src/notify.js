/**
 * Whether anyone would see ender's lines: started from a desktop button there is no terminal, and the game takes long
 * enough to appear that a click with no answer gets clicked again. ender web's jobs show their own progress.
 */
export const fromDesktop = (env = process.env, interactive = Boolean(process.stdout.isTTY)) =>
	!interactive && !env.ENDER_JOB && Boolean(env.DISPLAY || env.WAYLAND_DISPLAY);

const spawnText = async command => {
	const child = Bun.spawn(command, { stdout: 'pipe', stderr: 'ignore' });
	const stdout = await new Response(child.stdout).text();

	return { code: await child.exited, stdout };
};

/**
 * One desktop notification per launch, each message replacing the last, through notify-send; a no-op where it is not
 * wanted or cannot be sent. `sticky` keeps a message up until the next replaces it.
 */
export const desktopNotifier = ({ enabled = fromDesktop(), platform = process.platform, run = spawnText } = {}) => {
	let id;

	return async (summary, body, { sticky = false, urgency } = {}) => {
		if (!enabled || platform !== 'linux') return;

		const command = [
			'notify-send',
			'--app-name=Ender',
			'--print-id',
			...(id ? [`--replace-id=${id}`] : []),
			...(sticky ? ['--expire-time=0'] : []),
			...(urgency ? [`--urgency=${urgency}`] : []),
			summary,
			body,
		];

		try {
			const { code, stdout } = await run(command);

			if (code === 0 && /^\d+$/.test(stdout.trim())) id = stdout.trim();
		} catch {
			// No notify-send: the terminal lines are all there is.
		}
	};
};
