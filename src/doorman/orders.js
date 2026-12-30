import { rm } from 'node:fs/promises';
import { connect, createServer } from 'node:net';

const LONGEST_ORDER = 1024;

/** Hands `heard` each whole line that arrives, parsed; anything that is not one hangs up. */
const onLines = (socket, heard, longest = Infinity) => {
	let received = '';

	socket.setEncoding('utf8');
	socket.on('data', chunk => {
		const lines = (received + chunk).split('\n');

		received = lines.pop();

		try {
			if (received.length > longest) throw new Error('too long');
			for (const line of lines) heard(JSON.parse(line));
		} catch {
			socket.destroy();
		}
	});
};

/**
 * Takes orders for a doorman from other processes, over a socket only its owner can open: `{ order: 'sleep', force }`
 * is answered with a line of `progress` for each step and one `outcome`. Whoever holds the server's port calls this, so
 * a socket already there was left by one that is gone.
 */
export const takeOrders = async (path, doorman) => {
	await rm(path, { force: true });

	const listener = createServer(socket => {
		const tell = line => socket.writable && socket.write(`${JSON.stringify(line)}\n`);

		socket.on('error', () => socket.destroy());
		onLines(
			socket,
			({ order, force }) => {
				if (order !== 'sleep') return socket.destroy();

				doorman.sleep({ force: force === true, progress: progress => tell({ progress }) }).then(
					outcome => {
						tell({ outcome });
						socket.end();
					},
					() => socket.destroy(),
				);
			},
			LONGEST_ORDER,
		);
	});

	await new Promise((resolve, reject) => {
		listener.once('error', reject);
		listener.listen({ path }, resolve);
	});

	return () => listener.close();
};

/** Orders the doorman behind `path` to sleep; undefined when it ended without an outcome, a throw when none listens. */
export const orderSleep = (path, { force = false, progress = () => {} } = {}) =>
	new Promise((resolve, reject) => {
		const socket = connect({ path });
		let outcome;

		socket.on('connect', () => socket.write(`${JSON.stringify({ order: 'sleep', force })}\n`));
		socket.on('error', reject);
		socket.on('close', () => resolve(outcome));
		onLines(socket, line => {
			if (line.progress) progress(line.progress);
			else outcome = line.outcome;
		});
	});
