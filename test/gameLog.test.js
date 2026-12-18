import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { plainLog } from '../src/gameLog';
import { runCopying } from '../src/launch';

const AT = 1_766_100_000_000;
const clock = new Date(AT).toTimeString().slice(0, 8);

/** One event as Mojang's logging config has the game print it, LegacyXMLLayout's own shape. */
const event = ({ level = 'INFO', thread = 'Render thread', message, thrown }) =>
	[
		`<log4j:Event logger="net.minecraft.client.Minecraft" timestamp="${AT}" level="${level}" thread="${thread}">`,
		`  <log4j:Message><![CDATA[${message}]]></log4j:Message>`,
		...(thrown ? [`  <log4j:Throwable><![CDATA[${thrown}]]></log4j:Throwable>`] : []),
		'</log4j:Event>',
		'',
	].join('\n');

/** Everything `plainLog` answers for `text` arriving in `chunks` pieces of that size. */
const through = (text, size = text.length) => {
	const plain = plainLog();
	let out = '';

	for (let at = 0; at < text.length; at += size) out += plain.push(text.slice(at, at + size));

	return out + plain.end();
};

describe("the game's log on the console", () => {
	test('reads as the lines the game writes to logs/latest.log, not as XML', () => {
		expect(through(event({ message: 'Setting user: Steve' }))).toBe(
			`[${clock}] [Render thread/INFO]: Setting user: Steve\n`,
		);
	});

	test('reads the same however its bytes are split as they arrive', () => {
		const text = `${event({ message: 'Loading 42 mods' })}${event({ level: 'WARN', thread: 'Worker-Main-1', message: 'Missing texture' })}`;
		const whole = through(text);

		expect(whole).toBe(
			`[${clock}] [Render thread/INFO]: Loading 42 mods\n[${clock}] [Worker-Main-1/WARN]: Missing texture\n`,
		);

		for (let size = 1; size < 40; size++) expect(through(text, size)).toBe(whole);
	});

	test('leaves out the indent the layout puts before each event', () => {
		const text = `  ${event({ message: 'Loading 42 mods' })}  ${event({ message: 'Setting user: Steve' })}`;

		expect(through(text)).toBe(
			`[${clock}] [Render thread/INFO]: Loading 42 mods\n[${clock}] [Render thread/INFO]: Setting user: Steve\n`,
		);
	});

	test('keeps what the game printed before its logging was set up as it was', () => {
		const early = '[12:00:00] [main/INFO]: Loading Minecraft 26.4.1 with Fabric Loader 0.18.4\n';

		expect(through(`${early}${event({ message: 'Setting user: Steve' })}`)).toBe(
			`${early}[${clock}] [Render thread/INFO]: Setting user: Steve\n`,
		);
	});

	test('puts an error under the line that reported it', () => {
		expect(
			through(
				event({
					level: 'ERROR',
					message: 'Failed to load mod',
					thrown: 'java.lang.RuntimeException: broke\n\tat a.b.C.d(C.java:1)\n',
				}),
			),
		).toBe(
			`[${clock}] [Render thread/ERROR]: Failed to load mod\njava.lang.RuntimeException: broke\n\tat a.b.C.d(C.java:1)\n`,
		);
	});

	test('reads what XML had to escape back as the game wrote it', () => {
		const text = event({ thread: 'Server &quot;A&quot; &amp; B', message: 'a ]]]]><![CDATA[> in chat <b>' });

		expect(through(text)).toBe(`[${clock}] [Server "A" & B/INFO]: a ]]> in chat <b>\n`);
	});

	test('passes on what is left when the game stops partway through an event', () => {
		expect(through('<log4j:Event logger="x" level="INFO"')).toBe('<log4j:Event logger="x" level="INFO"');
	});
});

describe('a launch', () => {
	let home;

	beforeEach(async () => {
		home = await mkdtemp(join(tmpdir(), 'ender-gamelog-'));
	});

	afterEach(() => rm(home, { recursive: true, force: true }));

	/** A game that prints one log event the way Mojang's logging config has it print. */
	const game = async () => {
		const out = join(home, 'game.out');

		await Bun.write(out, event({ message: 'Setting user: Steve' }));

		return ['cat', out];
	};

	test('prints the game log plainly and keeps it plainly for ender crash', async () => {
		const printed = [];
		const log = join(home, 'launch.log');

		await runCopying(await game(), { cwd: home, env: {} }, log, {
			out: { write: chunk => printed.push(Buffer.from(chunk).toString()) },
		});

		expect(printed.join('')).toBe(`[${clock}] [Render thread/INFO]: Setting user: Steve\n`);
		expect(await Bun.file(log).text()).toBe(`[${clock}] [Render thread/INFO]: Setting user: Steve\n`);
	});

	test('prints it plainly with no log kept and no secret to leave out', async () => {
		const printed = [];

		await runCopying(await game(), { cwd: home, env: {} }, undefined, {
			out: { write: chunk => printed.push(Buffer.from(chunk).toString()) },
		});

		expect(printed.join('')).toBe(`[${clock}] [Render thread/INFO]: Setting user: Steve\n`);
	});
});
