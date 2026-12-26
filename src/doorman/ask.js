import { connect } from 'node:net';

import { handshake, INTENT, packet, readPacket, readVarint } from './protocol';

/** A server's icon alone is tens of thousands of characters, and mods add to the rest. */
const LONGEST_STATUS = 2 ** 21;

/** What a server answers the multiplayer list with, or undefined when it gives no answer in time. */
export const askStatus = (port, { host = '127.0.0.1', timeout = 5000 } = {}) =>
	new Promise(resolve => {
		const socket = connect({ port, host });
		let received = Buffer.alloc(0);

		const finish = status => {
			clearTimeout(timer);
			socket.destroy();
			resolve(status);
		};
		const timer = setTimeout(finish, timeout);

		socket.on('connect', () =>
			socket.write(Buffer.concat([handshake({ protocol: -1, host, port, intent: INTENT.status }), packet(0)])),
		);
		socket.on('data', chunk => {
			received = Buffer.concat([received, chunk]);

			try {
				const answer = readPacket(received, 0, LONGEST_STATUS);

				if (answer) finish(JSON.parse(answer.body.toString('utf8', readVarint(answer.body).next)));
			} catch {
				finish();
			}
		});
		socket.on('error', () => finish());
		socket.on('close', () => finish());
	});

/** Whether anything takes a connection there. */
export const isListening = (port, { host = '127.0.0.1', timeout = 5000 } = {}) =>
	new Promise(resolve => {
		const socket = connect({ port, host });

		const finish = answer => {
			clearTimeout(timer);
			socket.destroy();
			resolve(answer);
		};
		const timer = setTimeout(finish, timeout, false);

		socket.on('connect', () => finish(true));
		socket.on('error', () => finish(false));
	});
