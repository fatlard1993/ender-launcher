import { addIcon, claimLinks, releaseLinks, removeIcon, stableCommand } from '../desktop';
import { done, info, paint, warn } from '../out';
import { selfCommand } from './web';

const MENUS = { darwin: 'your Applications folder', win32: 'the Start menu' };

/** Says whether the index's Open in ender buttons reach this ender, and why not when they do not. */
const sayLinks = async command => {
	try {
		const claimed = await claimLinks({ command });

		if (claimed === undefined) {
			info(paint.dim("  The index's Open in ender buttons do not reach ender on macOS yet; ender open <link> does"));
		} else info(paint.dim(`  ender:// links open their page in ender web: ${claimed}`));
	} catch (error) {
		warn(`The index's Open in ender buttons will not reach ender: ${error.message}`);
	}
};

export const add = async () => {
	const command = stableCommand(selfCommand([]));
	const place = await addIcon({ command });

	done(
		`Ender is in ${MENUS[process.platform] ?? 'your app menu'}: it opens ender web, which stops once its page is closed`,
	);
	info(paint.dim(`  ${place}`));
	await sayLinks(command);
	info(paint.dim('  ender desktop remove takes it away'));

	return 0;
};

export const remove = async () => {
	const removed = await removeIcon();

	try {
		await releaseLinks();
	} catch (error) {
		warn(`ender:// links may still open ender: ${error.message}`);
	}

	if (removed.length === 0) {
		info('No Ender icon was there to remove');

		return 0;
	}

	done('Removed the Ender icon');

	for (const place of removed) info(paint.dim(`  ${place}`));

	return 0;
};
