import { createServer } from 'node:net';

import { readPacket, statusAnswer } from '../../src/doorman/protocol';

/** Runs where a server's java would: says its version, answers the list with who is in the file `on`, saves on a stop. */
if (process.argv.includes('-version')) {
	console.log('openjdk version "25.0.1"');
	process.exit(0);
}

const server = createServer(socket => {
	let received = Buffer.alloc(0);

	socket.on('error', () => {});
	socket.on('data', async chunk => {
		received = Buffer.concat([received, chunk]);

		const first = readPacket(received);

		if (!first || !readPacket(received, first.next)) return;

		const names = JSON.parse(await Bun.file('on').text());

		socket.write(
			statusAnswer({
				version: { name: '26.4', protocol: 778 },
				players: { max: 20, online: names.length, sample: names.map(name => ({ name })) },
				description: 'A stand-in',
			}),
		);
	});
});

server.listen(Number(process.argv[process.argv.indexOf('--port') + 1]));

process.on('SIGTERM', async () => {
	await Bun.write('saved', 'yes');
	process.exit(143);
});
