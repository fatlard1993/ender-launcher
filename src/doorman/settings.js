const UNITS = { s: 1000, m: 60_000, h: 3_600_000 };

/** How long a server is empty before it sleeps when it is told to sleep and not told when. */
const SLEEP_AFTER = '2h';

export const durationMs = value => {
	const [, amount, unit = 'm'] = /^(\d+(?:\.\d+)?)([hms])?$/.exec(value) ?? [];

	return amount === undefined ? undefined : Number(amount) * UNITS[unit];
};

/** `sleepAfter` as ender set takes it: a length of time, on for the usual one, off for undefined. */
export const sleepAfterFrom = raw => {
	if (raw === 'off') return undefined;
	if (raw === 'on') return SLEEP_AFTER;
	if (!(durationMs(raw) > 0)) {
		throw new Error(`sleepAfter is a time such as 90m or 2h, on for ${SLEEP_AFTER}, or off, not "${raw}"`);
	}

	return /\d$/.test(raw) ? `${raw}m` : raw;
};

export const wokenByFrom = raw => {
	if (raw !== 'known' && raw !== 'anyone') throw new Error(`wokenBy is known or anyone, not "${raw}"`);

	return raw;
};
