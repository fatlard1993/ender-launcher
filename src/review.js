/** The line a launch that left an update for its player to review ends on, which ender web offers to take. */
export const UPDATE_WAITING = 'An update is waiting for your review';

/** The line before what an update would change, as a review shows it. */
export const wouldChange = name => `An update would change ${name}:`;

/** What a review said an update would change, read back from the lines a launch printed; undefined when none waits. */
export const waitingChanges = (lines, name) => {
	const end = lines.findLastIndex(line => line.includes(UPDATE_WAITING));

	if (end === -1) return undefined;

	const start = lines.findLastIndex((line, at) => at < end && line.includes(wouldChange(name)));

	return lines
		.slice(start + 1, end)
		.map(line => line.trim())
		.filter(Boolean);
};
