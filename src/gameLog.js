const OPEN = '<log4j:Event';
const CLOSE = '</log4j:Event>';

const ENTITIES = { quot: '"', amp: '&', lt: '<', gt: '>', apos: "'" };

const decoded = text =>
	text.replaceAll(/&(quot|amp|lt|gt|apos|#\d+|#x[\da-f]+);/gi, (whole, name) => {
		if (name[0] !== '#') return ENTITIES[name.toLowerCase()];

		return String.fromCodePoint(
			name[1].toLowerCase() === 'x' ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1)),
		);
	});

/** An element's text, its CDATA sections as they are and the rest decoded: LegacyXMLLayout splits a `]]>` across two. */
const textOf = (event, element) => {
	const found = new RegExp(`<log4j:${element}>([\\s\\S]*?)</log4j:${element}>`).exec(event);

	if (!found) return undefined;

	return found[1]
		.split(/(<!\[CDATA\[[\s\S]*?\]\]>)/)
		.map(part => (part.startsWith('<![CDATA[') ? part.slice(9, -3) : decoded(part)))
		.join('');
};

const clockOf = timestamp => {
	const at = new Date(Number(timestamp));

	return Number.isNaN(at.getTime()) ? '??:??:??' : at.toTimeString().slice(0, 8);
};

/** One event as the line the game's own logging config writes to logs/latest.log: `[time] [thread/level]: message`. */
const lineOf = event => {
	const attributes = Object.fromEntries(
		[...event.slice(0, event.indexOf('>')).matchAll(/(\w+)="([^"]*)"/g)].map(([, name, value]) => [
			name,
			decoded(value),
		]),
	);
	const thrown = textOf(event, 'Throwable');
	const line = `[${clockOf(attributes.timestamp)}] [${attributes.thread}/${attributes.level}]: ${textOf(event, 'Message') ?? ''}\n`;

	if (!thrown) return line;

	return `${line}${thrown.endsWith('\n') ? thrown : `${thrown}\n`}`;
};

/**
 * Turns the game's console output into plain lines as it arrives. Mojang's logging config, which ender passes because
 * it is what keeps old versions safe from Log4Shell, prints each event to the console as XML meant for a launcher to
 * read; each becomes the line the game writes to logs/latest.log. What is not an event, such as what the loader
 * prints before logging is set up, passes on as it came. `push` answers what is whole so far, holding back an event
 * or line still arriving, and `end` answers what was held.
 */
export const plainLog = () => {
	let held = '';
	let afterEvent = false;

	return {
		push: text => {
			let out = '';

			held += text;

			for (;;) {
				if (afterEvent && held !== '' && held !== '\r') {
					held = held.replace(/^\r?\n/, '');
					afterEvent = false;
				}

				const open = held.indexOf(OPEN);

				if (open === -1) {
					const whole = held.lastIndexOf('\n') + 1;

					out += held.slice(0, whole);
					held = held.slice(whole);

					return out;
				}

				const close = held.indexOf(CLOSE, open);

				out += held.slice(0, open).replace(/(^|\n)[ \t]+$/, '$1');

				if (close === -1) {
					held = held.slice(open);

					return out;
				}

				out += lineOf(held.slice(open, close));
				held = held.slice(close + CLOSE.length);
				afterEvent = true;
			}
		},
		end: () => {
			const rest = held;

			held = '';

			return rest;
		},
	};
};
