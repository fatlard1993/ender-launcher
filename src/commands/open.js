import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

import { openInBrowser } from '../browser';
import { EnderLinkError, parseEnderLink } from '../enderLink';
import { detach } from '../jobs';
import { desktopNotifier } from '../notify';
import { paths } from '../paths';
import { done, info, paint } from '../out';
import { PORT, enderAt, keyFile, keyOf, keyWorks, keyedUrl, selfCommand } from './web';

/** The button on each kind of page that installs what it shows, which only the player presses. */
export const PRESS = { mod: 'Install', pack: 'Import as an instance' };

/** How long a starting ender web has to answer before ender open says it did not. */
export const START_SECONDS = 15;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/** Waits for an ender web to answer on the port, answering whether one did within the time. */
export const answersWithin = async (port, { seconds = START_SECONDS, answering = enderAt, pause = sleep } = {}) => {
	for (let waited = 0; waited < seconds * 1000; waited += 250) {
		if (await answering(port)) return true;

		await pause(250);
	}

	return answering(port);
};

/** The key the ender web on the port answers to, waited for while a starting one writes it; undefined if none does. */
export const workingKey = async (
	port,
	{ seconds = START_SECONDS, keyed = keyOf, works = keyWorks, pause = sleep } = {},
) => {
	for (let waited = 0; waited < seconds * 1000; waited += 250) {
		const key = await keyed(port);

		if (await works(port, key)) return key;

		await pause(250);
	}

	return undefined;
};

/**
 * Shows the page an ender:// link names in ender web, starting ender web in the background when none answers. It only
 * shows the page: what the link names is installed when the player presses Install there, never by the link.
 */
export const open = async (
	{ positionals = [], rest = [], flags = {} },
	{
		answering = enderAt,
		start = detach,
		browse = openInBrowser,
		notify = desktopNotifier(),
		pause = sleep,
		log = join(paths.cache, 'web.log'),
		keyed = keyOf,
		works = keyWorks,
	} = {},
) => {
	const links = [...positionals, ...rest];

	if (links.length !== 1) {
		throw new Error(
			`ender open takes one ender:// link, as the index's Open in ender button makes; it was given ${links.length}`,
		);
	}

	let asked;

	try {
		asked = parseEnderLink(links[0]);
	} catch (error) {
		// Opened from a browser there is no terminal to read the refusal in
		if (error instanceof EnderLinkError)
			await notify('Ender did not open that link', error.message, { urgency: 'critical' });

		throw error;
	}

	const port = Number(flags.port ?? PORT);

	if (!(await answering(port))) {
		info(`Starting ender web on port ${port}, which can take a few seconds`);
		await mkdir(paths.cache, { recursive: true });
		start(selfCommand(['web', '--port', String(port), '--no-open', '--until-idle']), log);

		if (!(await answersWithin(port, { answering, pause }))) {
			const said = `ender web did not answer on port ${port} within ${START_SECONDS} seconds; what it said is in ${log}`;

			await notify('Ender did not open that link', said, { urgency: 'critical' });
			throw new Error(said);
		}
	}

	const key = await workingKey(port, { keyed, works, pause });
	const url = keyedUrl(port, key, asked.route);

	done(
		`ender web shows the ${asked.kind} ${asked.repo}: nothing is installed until you press ${PRESS[asked.kind]} there`,
	);
	info(url);
	if (!key) info(`  ender web's key is not in ${keyFile(port)}, so the page cannot install anything`);

	if (flags.open !== false && !(await browse(url))) info(paint.dim('  No browser opened; open the address above'));

	return 0;
};
