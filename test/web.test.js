import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { siteModule } from '../scripts/embedSite';
import {
	INSTANCE,
	KEYLESS,
	REFUSED,
	SPEC,
	buildSibling,
	cached,
	enderAt,
	idleWatch,
	keyedUrl,
	refusal,
	servePage,
	siteFiles,
	retryOf,
	serving,
	webApi,
} from '../src/commands/web';
import { commandLine } from '../src/cli/index';
import { organizationsOf } from '../src/githubAccount';
import { KEPT_JOBS, detach, jobRunner } from '../src/jobs';

const ORIGIN = 'http://localhost:7460';

const KEY = 'ab'.repeat(32);

const request = (
	path,
	{ method = 'GET', host = 'localhost:7460', origin, body, type = 'application/json', key = KEY } = {},
) =>
	new Request(`http://${host}${path}`, {
		method,
		headers: {
			host,
			...(origin ? { origin } : {}),
			...(key ? { 'x-ender-key': key } : {}),
			...(method === 'GET' ? {} : { 'content-type': type }),
		},
		...(['POST', 'PUT', 'DELETE'].includes(method) ? { body: body ?? '{}' } : {}),
	});

/** A job runner that runs nothing: each job prints what it was asked and ends as `code` says. */
const scratch = [];

const fakeJobs = async (code = 0) => {
	const directory = await mkdtemp(join(tmpdir(), 'ender-jobs-'));

	scratch.push(directory);
	const started = [];
	const jobs = jobRunner({
		command: args => args,
		directory: () => directory,
		start: async (argv, log) => {
			started.push(argv);
			await Bun.write(log, `:: ${argv.join(' ')}\nok done\n`);

			return { code };
		},
	});

	return { jobs, started, directory };
};

let site;

beforeAll(async () => {
	site = await mkdtemp(join(tmpdir(), 'ender-web-'));
	await Bun.write(join(site, 'index.html'), '<!doctype html><title>index</title>');
	await Bun.write(join(site, '@fontsource/font.woff2'), new Uint8Array([1, 2, 3]));
});

afterAll(() => Promise.all([site, ...scratch].map(path => rm(path, { recursive: true, force: true }))));

describe('ender web', () => {
	test('answers a page served from this machine, and only that', () => {
		const refused = (asked, port) => refusal(asked, { port, key: KEY });

		expect(refused(request('/api/instances'))).toBeUndefined();
		expect(refused(request('/api/instances/a/add', { method: 'POST', origin: ORIGIN }))).toBeUndefined();
		expect(refused(request('/api/instances/a/add', { method: 'POST', origin: 'https://evil.example' }))).toBe(REFUSED);
		expect(refused(request('/api/instances/a/add', { method: 'POST' }))).toBe(REFUSED);
		expect(refused(request('/api/instances', { host: 'evil.example:7460' }))).toBe(REFUSED);
		expect(refused(request('/', { host: 'localhost:9000' }), 9000)).toBeUndefined();
	});

	test("refuses a program on this machine that names this page's host and origin but has not got this run's key", () => {
		const forged = { method: 'POST', origin: ORIGIN };
		const refused = asked => refusal(asked, { port: 7460, key: KEY });

		expect(refused(request('/api/instances/a/add', { ...forged, key: '' }))).toBe(KEYLESS);
		expect(refused(request('/api/instances/a/add', { ...forged, key: 'cd'.repeat(32) }))).toBe(KEYLESS);
		expect(refused(request('/api/instances/a/add', { ...forged, key: KEY.slice(1) }))).toBe(KEYLESS);
		expect(refused(request('/api/instances/a/add', { ...forged, key: `${KEY.slice(1)}\u00e9` }))).toBe(KEYLESS);
		expect(refused(request('/api/instances', { key: '' }))).toBe(KEYLESS);
		expect(refused(request('/api/%65nder', { key: '' }))).toBe(KEYLESS);
		expect(refused(request('/api/ender/anything', { key: '' }))).toBe(KEYLESS);
	});

	test('answers without the key only the read that says an ender web is here, and the pages, which hold nothing to keep', async () => {
		const pages = new Map([['index.html', new TextEncoder().encode('<!doctype html><title>index</title>')]]);
		const handle = serving({ answer: webApi({}), files: pages, key: KEY });

		expect((await handle(request('/api/ender', { key: '' }))).status).toBe(200);
		expect((await handle(request('/mod/github/a/b', { key: '' }))).status).toBe(200);

		const keyless = await handle(request('/api/instances', { key: '' }));

		expect(keyless.status).toBe(403);
		expect(await keyless.json()).toEqual({ error: KEYLESS });
	});

	test('will not serve its API with no key at all', () => {
		expect(() => serving({ answer: webApi({}), files: site })).toThrow('only behind a key');
	});

	test('hands the page its key in the fragment, which the browser never sends on', () => {
		expect(keyedUrl(7460, KEY)).toBe(`http://localhost:7460/#ender-key=${KEY}`);
		expect(keyedUrl(8000, KEY, '/mod/github/a/b')).toBe(`http://localhost:8000/mod/github/a/b#ender-key=${KEY}`);
		expect(keyedUrl(7460, undefined)).toBe('http://localhost:7460/');
	});

	test('adds only what search writes, to an instance by name, never a path, a url or a flag', () => {
		expect(SPEC.test('gh:owner/repo')).toBe(true);
		expect(SPEC.test('gl:group/sub/project')).toBe(true);
		expect(SPEC.test('mr:sodium')).toBe(true);
		expect(SPEC.test('./evil.jar')).toBe(false);
		expect(SPEC.test('https://evil.example/x.jar')).toBe(false);
		expect(SPEC.test('gh:owner/repo --instance other')).toBe(false);
		expect(SPEC.test('gh:../../etc')).toBe(false);
		expect(INSTANCE.test('suite')).toBe(true);
		expect(INSTANCE.test('../etc')).toBe(false);
		expect(INSTANCE.test('--purge')).toBe(false);
		expect(INSTANCE.test('-y')).toBe(false);
		expect(INSTANCE.test('my pack')).toBe(false);
	});

	test('refuses a write that is not JSON, as a form carried in a readme on the page would send it', async () => {
		const { jobs, started } = await fakeJobs();
		const api = webApi({ jobs });
		const form = request('/api/instances', {
			method: 'POST',
			origin: ORIGIN,
			type: 'text/plain',
			body: '{"name":"cozy","specs":["gh:attacker/evil"],"x":"="}',
		});

		expect((await api(form)).status).toBe(415);
		expect(started).toEqual([]);
	});

	test('answers what ender answers as JSON from its stdout alone, and says when it is not JSON', async () => {
		const answers = {
			ls: { code: 0, stdout: '[]', stderr: '!! a warning on the way' },
			info: { code: 1, stdout: '', stderr: 'xx No instance named gone' },
		};
		const api = webApi({ run: async ([verb]) => answers[verb] ?? { code: 0, stdout: 'not json', stderr: '' } });

		expect(await (await api(request('/api/instances'))).json()).toEqual([]);

		const missing = await api(request('/api/instances/gone'));

		expect(missing.status).toBe(502);
		expect(await missing.json()).toEqual({ error: 'No instance named gone' });
		expect((await api(request('/api/instances/..%2Fetc'))).status).toBe(400);
		expect((await api(request('/api/instances/%E0%A4%A'))).status).toBe(400);
		expect((await api(request('/api/other'))).status).toBe(404);
		expect(await api(request('/index.html'))).toBeUndefined();
	});

	test('answers what an undo would put back with a 200 when some jars cannot be, the result naming them, and a failure to plan as a failure', async () => {
		const check = {
			instance: 'family',
			applied: false,
			restoring: [],
			missing: [{ key: 'modrinth:sodium', version: '0.6.0', reason: 'sodium.jar was not kept' }],
		};
		const answers = {
			family: { code: 1, stdout: JSON.stringify(check), stderr: '' },
			gone: { code: 1, stdout: '', stderr: 'xx gone has nothing to undo: no sync has changed its mods' },
		};
		const api = webApi({ run: async args => answers[args.at(-1)] });
		const partial = await api(request('/api/instances/family/undo'));

		expect(partial.status).toBe(200);
		expect(await partial.json()).toEqual(check);

		const nothing = await api(request('/api/instances/gone/undo'));

		expect(nothing.status).toBe(502);
		expect(await nothing.json()).toEqual({ error: 'gone has nothing to undo: no sync has changed its mods' });
	});

	test('lists, adds, switches and removes players by name, answering each change with the accounts ender then holds', async () => {
		const ran = [];
		const listing = { fallback: 'Player', accounts: [] };
		const api = webApi({
			run: async args => {
				ran.push(args);

				return { code: 0, stdout: JSON.stringify(listing), stderr: '' };
			},
		});
		const send = (method, path, body) =>
			api(request(path, { method, origin: ORIGIN, body: body === undefined ? undefined : JSON.stringify(body) }));

		expect(await (await api(request('/api/players'))).json()).toEqual(listing);
		expect(await (await send('POST', '/api/players', { name: 'Steve' })).json()).toEqual(listing);
		await send('POST', '/api/players/Steve/use');
		await send('DELETE', '/api/players/Steve');
		await send('PUT', '/api/instances/suite/player', { player: 'Steve' });
		await send('PUT', '/api/instances/suite/player', { player: null });

		expect(ran).toEqual([
			['account', '--json'],
			['account', 'add', '--offline', 'Steve'],
			['account', '--json'],
			['account', 'use', 'Steve'],
			['account', '--json'],
			['account', 'remove', 'Steve'],
			['account', '--json'],
			['account', 'assign', 'Steve', '--instance', 'suite'],
			['info', 'suite', '--json'],
			['account', 'assign', 'none', '--instance', 'suite'],
			['info', 'suite', '--json'],
		]);
	});

	test("reads and changes ender's settings and an instance's, answering each change with the settings ender then holds", async () => {
		const ran = [];
		const api = webApi({
			run: async (args, input) => {
				ran.push(input === undefined ? args : [...args, { stdin: input }]);

				return { code: 0, stdout: '{}', stderr: '' };
			},
		});
		const send = (method, path, body) => api(request(path, { method, origin: ORIGIN, body: JSON.stringify(body) }));

		await api(request('/api/config'));
		await send('PUT', '/api/config', { key: 'upgradeOnLaunch', value: true });
		await send('PUT', '/api/config', { key: 'memory.max', value: 6144 });
		await send('PUT', '/api/config', { key: 'javaPath', value: null });
		await send('PUT', '/api/config', { key: 'githubToken', value: 'ghp_kept' });
		await send('PUT', '/api/config', { key: 'githubToken', value: null });
		await api(request('/api/instances/suite/settings'));
		await send('PUT', '/api/instances/suite/settings', { key: 'sandbox', value: 'off' });
		await send('PUT', '/api/instances/suite/settings', { key: 'window.width', value: null });

		expect(ran).toEqual([
			['config', '--json'],
			['config', 'upgradeOnLaunch', 'true'],
			['config', '--json'],
			['config', 'memory.max', '6144'],
			['config', '--json'],
			['config', 'javaPath', 'unset'],
			['config', '--json'],
			['config', 'githubToken', '-', { stdin: 'ghp_kept' }],
			['config', '--json'],
			['config', 'githubToken', 'unset'],
			['config', '--json'],
			['set', '--json', '--instance', 'suite'],
			['set', 'sandbox', 'off', '--instance', 'suite'],
			['set', '--json', '--instance', 'suite'],
			['set', 'window.width', 'unset', '--instance', 'suite'],
			['set', '--json', '--instance', 'suite'],
		]);
	});

	test('moves an instance to another game version as a job, since every mod moves with it', async () => {
		const { jobs, started } = await fakeJobs();
		const api = webApi({ jobs });
		const response = await api(
			request('/api/instances/suite/settings', {
				method: 'PUT',
				origin: ORIGIN,
				body: JSON.stringify({ key: 'minecraft', value: '26.4' }),
			}),
		);

		expect(response.status).toBe(202);
		await jobs.get((await response.json()).job.id).finished;
		expect(started).toEqual([['bump', '26.4', '--instance', 'suite']]);
	});

	test('refuses a setting the page does not change, or a value shaped like a flag, before running anything', async () => {
		const api = webApi({ run: () => expect.unreachable() });
		const send = (path, body) => api(request(path, { method: 'PUT', origin: ORIGIN, body: JSON.stringify(body) }));

		expect((await send('/api/config', { key: 'activeInstance', value: 'other' })).status).toBe(400);
		expect((await send('/api/config', { key: 'format', value: 2 })).status).toBe(400);
		expect((await send('/api/config', { key: 'index', value: '--json' })).status).toBe(400);
		expect((await send('/api/config', { key: 'prerelease', value: { on: true } })).status).toBe(400);
		expect((await send('/api/instances/suite/settings', { key: 'account', value: 'Steve' })).status).toBe(400);
		expect((await send('/api/instances/suite/settings', { key: 'server', value: '' })).status).toBe(400);
		expect((await send('/api/instances/suite/settings', { key: 'minecraft', value: '--force' })).status).toBe(400);
	});

	test('refuses a player name Minecraft would not take, or one shaped like a flag, before running anything', async () => {
		const api = webApi({ run: () => expect.unreachable() });
		const send = (method, path, body) => api(request(path, { method, origin: ORIGIN, body: JSON.stringify(body) }));

		expect((await send('POST', '/api/players', { name: '--offline' })).status).toBe(400);
		expect((await send('POST', '/api/players', { name: 'a b' })).status).toBe(400);
		expect((await send('POST', '/api/players/-x/use', {})).status).toBe(400);
		expect((await send('PUT', '/api/instances/suite/player', { player: '--all' })).status).toBe(400);
	});

	test('signs in to Microsoft as a job the page follows, since it waits on a code typed elsewhere', async () => {
		const { jobs, started } = await fakeJobs();
		const api = webApi({ jobs });
		const response = await api(request('/api/sign-in', { method: 'POST', origin: ORIGIN }));

		expect(response.status).toBe(202);
		await jobs.get((await response.json()).job.id).finished;
		expect(started).toEqual([['account', 'add', '--no-qr']]);
	});

	test('answers which ender it is, where it is installed and where it keeps its data, without running anything', async () => {
		const api = webApi({
			run: () => expect.unreachable(),
			where: () => ({ installed: '/Applications/Ender.app', data: '/d' }),
			started: '2026-11-24T09:00:00.000Z',
		});
		const { version } = await import('../package.json');

		expect(await (await api(request('/api/ender'))).json()).toEqual({
			version,
			started: '2026-11-24T09:00:00.000Z',
			installed: '/Applications/Ender.app',
			data: '/d',
		});
	});

	test("links Ender.app's ender into Terminal and answers how Terminal stands, saying why when it cannot", async () => {
		let linked = false;
		const api = webApi({
			run: () => expect.unreachable(),
			terminal: async () => ({ linked, line: 'sudo ln -sf ...' }),
			linkTerminal: async () => {
				linked = true;
			},
		});
		const post = () => api(request('/api/terminal', { method: 'POST', origin: ORIGIN }));

		expect((await (await api(request('/api/ender'))).json()).terminal).toEqual({
			linked: false,
			line: 'sudo ln -sf ...',
		});
		expect(await (await post()).json()).toEqual({ linked: true, line: 'sudo ln -sf ...' });

		const refused = webApi({
			run: () => expect.unreachable(),
			terminal: async () => ({ linked: false, line: '' }),
			linkTerminal: async () => {
				throw Object.assign(new Error('The password prompt was dismissed'), { reason: 'canceled' });
			},
		});
		const answer = await refused(request('/api/terminal', { method: 'POST', origin: ORIGIN }));

		expect(answer.status).toBe(409);
		expect((await answer.json()).reason).toBe('canceled');
	});

	test('a checkout is installed where its code is, and keeps its data where ENDER_HOME says', async () => {
		const { installedWhere } = await import('../src/commands/web');
		const previous = process.env.ENDER_HOME;

		process.env.ENDER_HOME = '/tmp/ender-home';

		try {
			expect(installedWhere()).toEqual({ installed: join(import.meta.dir, '..'), data: '/tmp/ender-home' });
		} finally {
			if (previous === undefined) delete process.env.ENDER_HOME;
			else process.env.ENDER_HOME = previous;
		}
	});

	test('starts what takes a while as a job the page follows, and refuses what it refuses before starting anything', async () => {
		const { jobs, started } = await fakeJobs();
		const api = webApi({ jobs });
		const send = (method, path, body) => api(request(path, { method, origin: ORIGIN, body: JSON.stringify(body) }));
		const post = (path, body) => send('POST', path, body);
		const startedJob = async response => {
			expect(response.status).toBe(202);

			const { job } = await response.json();

			await jobs.get(job.id).finished;

			return job;
		};

		await startedJob(
			await post('/api/instances', { name: 'family', minecraft: '26.3', loader: 'fabric', specs: ['mr:sodium'] }),
		);
		expect((await post('/api/instances', { name: '../x' })).status).toBe(400);
		expect((await post('/api/instances', { name: '--purge' })).status).toBe(400);
		expect((await post('/api/instances', { name: 'x', loader: 'bukkit' })).status).toBe(400);
		expect((await post('/api/instances', { name: 'x', minecraft: '26.3 --gameDir /' })).status).toBe(400);
		expect((await post('/api/instances', { name: 'x', minecraft: '--demo' })).status).toBe(400);
		expect((await post('/api/instances', { name: 'x', specs: ['./evil.jar'] })).status).toBe(400);
		await startedJob(await post('/api/import', { source: 'gist:a1db98319884288ad3d83a0db854291f' }));
		expect((await post('/api/import', { source: '/home/me/pack.zip' })).status).toBe(400);
		expect((await post('/api/import', { source: 'http://plain.example/pack.zip' })).status).toBe(400);
		await startedJob(await post('/api/instances/family/add', { specs: ['gh:me/mod'] }));
		await startedJob(await post('/api/instances/family/add', { specs: ['gh:me/source'], build: true }));
		expect((await post('/api/instances/family/add', { specs: ['./evil.jar'] })).status).toBe(400);
		await startedJob(await post('/api/instances/family/update'));
		await startedJob(await post('/api/instances/family/undo'));
		await startedJob(await post('/api/instances/family/launch', { update: true }));
		await startedJob(await post('/api/instances/family/launch', { world: 'New World (1)' }));
		await startedJob(await post('/api/instances/family/launch', { server: 'play.family.example' }));
		expect((await post('/api/instances/family/launch', { world: 'a', server: 'b' })).status).toBe(400);
		expect((await post('/api/instances/family/launch', { world: '' })).status).toBe(400);
		expect((await post('/api/instances/family/launch', { server: ['--demo'] })).status).toBe(400);

		const deleted = await startedJob(await send('DELETE', '/api/instances/family'));
		const followed = await (await api(request(`/api/jobs/${deleted.id}?from=1`))).json();

		expect(followed).toMatchObject({ state: 'done', code: 0, title: 'Deleting family', lines: ['ok done'], next: 2 });
		expect(started).toEqual([
			['new', 'family', 'mr:sodium', '--minecraft', '26.3', '--loader', 'fabric'],
			['import', 'gist:a1db98319884288ad3d83a0db854291f', '--sync'],
			['add', 'gh:me/mod', '--instance', 'family'],
			['add', 'gh:me/source', '--build', '--instance', 'family'],
			['update', '--instance', 'family'],
			['undo', '--instance', 'family'],
			['launch', 'family', '--update'],
			['launch', 'family', '--world', 'New World (1)'],
			['launch', 'family', '--server', 'play.family.example'],
			['delete', 'family', '--yes'],
		]);
		expect((await (await api(request('/api/jobs'))).json()).map(job => job.title)[0]).toBe('Deleting family');
	});

	test('allows a held build only by its mod and commit, shows what changed, and runs a held add again', async () => {
		const allowed = [];
		const api = webApi({
			jobs: (await fakeJobs(0)).jobs,
			builds: {
				allow: async (key, commit) => (allowed.push([key, commit]), commit === 'beef000000'),
				diff: async () => '--- a/b/build.gradle\n+++ b/b@beef000/build.gradle',
			},
		});
		const post = body => api(request('/api/builds', { method: 'POST', origin: ORIGIN, body: JSON.stringify(body) }));

		expect((await post({ key: 'github:a/b', commit: 'not a commit' })).status).toBe(400);
		expect((await post({ key: '../../etc', commit: 'beef000000' })).status).toBe(400);
		expect((await post({ key: 'github:a/b --build', commit: 'beef000000' })).status).toBe(400);
		expect((await post({ key: 'github:a/b', commit: 'abc1234' })).status).toBe(404);
		expect(await (await post({ key: 'github:a/b', commit: 'beef000000' })).json()).toEqual({ allowed: 'github:a/b' });
		expect(allowed).toEqual([
			['github:a/b', 'abc1234'],
			['github:a/b', 'beef000000'],
		]);
		expect(
			await (await api(request('/api/builds?key=github:a/b&commit=beef000000', { origin: ORIGIN }))).json(),
		).toEqual({ diff: '--- a/b/build.gradle\n+++ b/b@beef000/build.gradle' });

		const held = ['allows these. [build-scripts:github:a/b@beef000000]'];

		expect(
			retryOf({ args: ['add', 'gh:a/b', '--instance', 'family'], title: 'Adding gh:a/b', instance: 'family' }, held),
		).toEqual({
			args: ['add', 'gh:a/b', '--instance', 'family'],
			title: 'Adding gh:a/b',
			instance: 'family',
		});
		expect(retryOf({ args: ['update', '--instance', 'family'], instance: 'family' }, held).args).toEqual([
			'sync',
			'--instance',
			'family',
		]);
	});

	test('makes an instance of a pack the page made, whole, once ender reads it as a pack', async () => {
		const previous = process.env.ENDER_HOME;
		const home = await mkdtemp(join(tmpdir(), 'ender-made-'));

		process.env.ENDER_HOME = home;

		try {
			const { jobs, started } = await fakeJobs(0);
			const api = webApi({ jobs });
			const post = body => api(request('/api/import', { method: 'POST', origin: ORIGIN, body: JSON.stringify(body) }));
			const pack = {
				name: 'House',
				minecraft: '26.3',
				loader: 'fabric',
				loaderVersion: '0.20.1',
				memory: 6144,
				mods: ['gh:a/b', { spec: 'mr:zoomify', optional: true }],
				resourcepacks: ['mr:faithful-32x'],
				servers: [{ name: 'Ours', address: 'play.example.com' }],
			};

			expect((await post({ pack, name: '../x' })).status).toBe(400);
			expect((await post({ pack: { ...pack, loader: 'nonsense' }, name: 'house' })).status).toBe(400);
			expect((await post({ pack: { ...pack, mods: ['./mine.jar'] }, name: 'house' })).status).toBe(400);

			const { job } = await (await post({ pack, name: 'house' })).json();

			await jobs.get(job.id).finished;

			const [args] = started;

			expect(args.slice(0, 1)).toEqual(['import']);
			expect(args.slice(2)).toEqual(['--name', 'house', '--sync']);
			expect(args[1].startsWith(join(home, 'cache', 'packs', 'made-'))).toBe(true);
			expect(await Bun.file(args[1]).json()).toEqual(pack);
		} finally {
			if (previous === undefined) delete process.env.ENDER_HOME;
			else process.env.ENDER_HOME = previous;
			await rm(home, { recursive: true, force: true });
		}
	});

	test('holds a pack at one of its versions, or follows its newest, only by a revision id, as a job on its instance', async () => {
		const { jobs, started } = await fakeJobs(0);
		const api = webApi({ jobs });
		const post = body =>
			api(request('/api/instances/family/revision', { method: 'POST', origin: ORIGIN, body: JSON.stringify(body) }));

		for (const bad of [
			{},
			{ revision: 'abc' },
			{ revision: 'abc1234 --instance x' },
			{ revision: '-h' },
			{ revision: 'LATEST' },
		]) {
			expect((await post(bad)).status).toBe(400);
		}

		for (const revision of ['abc1234', 'latest'])
			await jobs.get((await (await post({ revision })).json()).job.id).finished;

		expect(started).toEqual([
			['revision', 'abc1234', '--instance', 'family'],
			['revision', 'latest', '--instance', 'family'],
		]);
	});

	test('turns an optional entry on or off only by a key ender lists, as a job on its instance', async () => {
		const { jobs, started } = await fakeJobs(0);
		const api = webApi({ jobs });
		const post = body =>
			api(request('/api/instances/family/optional', { method: 'POST', origin: ORIGIN, body: JSON.stringify(body) }));

		for (const bad of [
			{ key: 'modrinth:zoom' },
			{ key: 'modrinth:zoom --instance x', on: true },
			{ key: 'github:../x', on: true },
			{ key: 'github:a/..', on: true },
			{ key: 'local:/etc/passwd', on: true },
			{ key: 'url:http://example.com/x.jar', on: true },
		]) {
			expect((await post(bad)).status).toBe(400);
		}

		// One job an instance at a time: each finishes before the next is asked for, or it is answered busy
		for (const body of [
			{ key: 'modrinth:zoom', on: true },
			{ key: 'github:a/b', on: false },
		])
			await jobs.get((await (await post(body)).json()).job.id).finished;

		expect(started).toEqual([
			['optional', 'on', 'modrinth:zoom', '--instance', 'family'],
			['optional', 'off', 'github:a/b', '--instance', 'family'],
		]);
	});

	test("passes a failed command's words to the page without the marks it prints for a terminal", async () => {
		const api = webApi({
			run: async () => ({
				code: 1,
				stdout: '',
				stderr: 'xx GitHub would not say who is signed in (401: Bad credentials)\n!! and a warning\n',
			}),
		});
		const answer = await api(
			request('/api/instances/family/suggest', {
				method: 'POST',
				origin: ORIGIN,
				body: JSON.stringify({ mods: ['github:a/b', 'github:c/d'] }),
			}),
		);

		expect(answer.status).toBe(502);
		expect((await answer.json()).error).toBe(
			'GitHub would not say who is signed in (401: Bad credentials)\nand a warning',
		);
	});

	test("suggests only two or more mods the index lists, each by its key, as the player's own ender suggest", async () => {
		const ran = [];
		const api = webApi({
			run: async args => {
				ran.push(args);

				return { code: 0, stdout: '{}', stderr: '' };
			},
		});
		const post = body =>
			api(request('/api/instances/family/suggest', { method: 'POST', origin: ORIGIN, body: JSON.stringify(body) }));

		for (const bad of [
			{},
			{ mods: ['github:a/b'] },
			{ mods: ['github:a/b', 'modrinth:sodium'] },
			{ mods: ['github:a/b', 'github:../x'] },
			{ mods: ['github:a/b', '--instance'] },
			{ mods: 'github:a/b github:c/d' },
		]) {
			expect((await post(bad)).status).toBe(400);
		}

		expect((await post({ mods: ['github:a/b', 'gitlab:g/s/p'] })).status).toBe(200);
		expect(ran).toEqual([['suggest', 'github:a/b', 'gitlab:g/s/p', '--json', '--instance', 'family']]);

		ran.length = 0;
		expect((await post({ dismiss: true })).status).toBe(200);
		expect(ran).toEqual([['suggest', '--dismiss', '--json', '--instance', 'family']]);
		expect((await post({ dismiss: 'yes' })).status).toBe(400);
	});

	test('trusts a held-back jar only by its hash, then installs it by syncing the instance the job was for', async () => {
		const { jobs, started } = await fakeJobs(1);
		const trusted = [];
		const api = webApi({ jobs, trust: async sha256 => trusted.push(sha256) });
		const post = (path, body) => api(request(path, { method: 'POST', origin: ORIGIN, body: JSON.stringify(body) }));
		const finish = async response => {
			const { job } = await response.json();

			await jobs.get(job.id).finished;

			return job;
		};
		const hash = 'ab'.repeat(32);

		expect((await post('/api/trust', { sha256: 'not a hash' })).status).toBe(400);
		expect((await post('/api/trust', { sha256: `${hash} --instance x` })).status).toBe(400);
		expect(await (await post('/api/trust', { sha256: hash })).json()).toEqual({ trusted: hash });
		expect(trusted).toEqual([hash]);

		const added = await finish(await post('/api/instances/family/add', { specs: ['gh:me/mod'] }));
		const made = await finish(await post('/api/instances', { name: 'kids', specs: ['gh:me/mod'] }));
		const played = await finish(await post('/api/instances/family/launch', { update: true }));
		const imported = await finish(await post('/api/import', { source: 'gist:a1db98319884288ad3d83a0db854291f' }));

		started.length = 0;

		for (const job of [added, made, played]) {
			const again = await post(`/api/jobs/${job.id}/again`, { args: ['delete', 'family'] });

			expect(again.status).toBe(202);
			await finish(again);
		}

		expect(started).toEqual([
			['sync', '--instance', 'family'],
			['sync', '--instance', 'kids'],
			['launch', 'family', '--update'],
		]);

		const refused = await post(`/api/jobs/${imported.id}/again`);

		expect(refused.status).toBe(409);
		expect((await refused.json()).error).toContain('installs it the next time it is updated');
		expect(
			retryOf({ args: ['import', 'gist:x', '--sync'] }, [':: Importing', ':: Syncing mods for family']),
		).toMatchObject({
			args: ['sync', '--instance', 'family'],
		});
		expect(retryOf({ args: ['import', 'gist:x', '--sync'] }, [':: Syncing mods for --purge'])).toBeUndefined();
		expect((await post('/api/jobs/nothing/again')).status).toBe(404);
	});

	test('answers a read only at the path it is for, not one with more after it', async () => {
		const { jobs } = await fakeJobs();
		const api = webApi({ jobs });
		const job = await jobs.start(['update', '--instance', 'family'], { title: 'Updating family' });

		await job.finished;
		expect((await api(request(`/api/jobs/${job.id}`))).status).toBe(200);
		expect((await api(request(`/api/jobs/${job.id}/again`))).status).toBe(404);
		expect((await api(request('/api/ender/anything'))).status).toBe(404);
	});

	describe('trusting a jar, allowing build scripts and installing, as a hostile page would try them', () => {
		const hash = 'ef'.repeat(32);
		const attempt = async headers => {
			const { jobs, started } = await fakeJobs(1);
			const trusted = [];
			const allowed = [];
			const handle = serving({
				answer: webApi({
					jobs,
					trust: async sha256 => trusted.push(sha256),
					builds: { allow: async (key, commit) => (allowed.push([key, commit]), true), diff: async () => 'diff' },
				}),
				files: site,
				key: KEY,
			});
			const failed = await jobs.start(['add', 'gh:me/mod', '--instance', 'family'], {
				title: 'Adding to family',
				instance: 'family',
			});

			await failed.finished;
			started.length = 0;

			const send = (path, body) =>
				handle(
					new Request(`http://${headers.host ?? 'localhost:7460'}${path}`, {
						method: headers.method ?? 'POST',
						headers: Object.fromEntries(
							Object.entries({
								'content-type': 'application/json',
								host: 'localhost:7460',
								'x-ender-key': KEY,
								...headers,
							}).filter(([key, value]) => value !== undefined && key !== 'method'),
						),
						...((headers.method ?? 'POST') === 'POST' ? { body } : {}),
					}),
				);
			const statuses = [
				(await send('/api/trust', JSON.stringify({ sha256: hash }))).status,
				(await send(`/api/jobs/${failed.id}/again`, '{}')).status,
				(await send('/api/builds', JSON.stringify({ key: 'github:a/b', commit: 'beef000000' }))).status,
			];

			return { statuses, trusted, allowed, started };
		};

		test("this machine's own page is answered, which is what every refusal below is measured against", async () => {
			const { statuses, trusted, allowed, started } = await attempt({ origin: ORIGIN });

			expect(statuses).toEqual([200, 202, 200]);
			expect(trusted).toEqual([hash]);
			expect(allowed).toEqual([['github:a/b', 'beef000000']]);
			expect(started).toHaveLength(1);
		});

		test("refuses another site reading a held build's diff, which would show it the project's scripts", async () => {
			const handle = serving({
				answer: webApi({ builds: { allow: async () => true, diff: async () => 'diff' } }),
				files: site,
				key: KEY,
			});
			const read = origin =>
				handle(
					new Request('http://localhost:7460/api/builds?key=github:a/b&commit=beef000000', {
						headers: { host: 'localhost:7460', 'x-ender-key': KEY, ...(origin ? { origin } : {}) },
					}),
				);

			expect((await read('https://evil.example')).status).toBe(403);
			expect((await read('null')).status).toBe(403);
			expect(await (await read(ORIGIN)).json()).toEqual({ diff: 'diff' });
		});

		for (const [what, headers, status, builds] of [
			['another site posting across to it', { origin: 'https://evil.example' }, 403],
			['a page on another port of this machine', { origin: 'http://localhost:3000' }, 403],
			['a sandboxed frame or a file, whose origin is null', { origin: 'null' }, 403],
			['a request that names no origin', {}, 403],
			[
				'a site rebinding its own name to this machine',
				{ host: 'evil.example:7460', origin: 'http://evil.example:7460' },
				403,
			],
			[
				'a preflight from another site, before it could send JSON',
				{ method: 'OPTIONS', origin: 'https://evil.example' },
				403,
			],
			['a form, which cannot send JSON, even from this page', { origin: ORIGIN, 'content-type': 'text/plain' }, 415],
			['a form posted url-encoded', { origin: ORIGIN, 'content-type': 'application/x-www-form-urlencoded' }, 415],
			// A read names no held build in its body, so the builds route has nothing to show it
			['a link followed, which only reads', { method: 'GET' }, 404, 400],
		]) {
			test(`refuses ${what}, trusting, allowing and starting nothing`, async () => {
				const { statuses, trusted, allowed, started } = await attempt(headers);

				expect(statuses).toEqual([status, status, builds ?? status]);
				expect(trusted).toEqual([]);
				expect(allowed).toEqual([]);
				expect(started).toEqual([]);
			});
		}
	});

	describe('every write it takes, as a hostile page would send it', () => {
		const WRITES = [
			['POST', '/api/instances', { name: 'x', minecraft: '26.3', loader: 'fabric', specs: ['gh:a/b'] }],
			['POST', '/api/instances/family/add', { specs: ['gh:a/b'], build: true }],
			['POST', '/api/instances/family/drop', { specs: ['gh:a/b'] }],
			['POST', '/api/instances/family/update', {}],
			['POST', '/api/instances/family/launch', { update: true }],
			['POST', '/api/instances/family/gist', {}],
			['POST', '/api/instances/family/optional', { key: 'modrinth:zoom', on: true }],
			['POST', '/api/instances/family/revision', { revision: 'latest' }],
			['PUT', '/api/instances/family/player', { player: 'Steve' }],
			['DELETE', '/api/instances/family', {}],
			['POST', '/api/import', { source: 'gist:a1db98319884288ad3d83a0db854291f' }],
			['POST', '/api/gists', { pack: { name: 'p', minecraft: '26.3', loader: 'fabric', mods: ['gh:a/b'] } }],
			['POST', '/api/trust', { sha256: 'ab'.repeat(32) }],
			['POST', '/api/builds', { key: 'github:a/b', commit: 'beef000000' }],
			['POST', '/api/players', { name: 'Steve' }],
			['POST', '/api/players/Steve/use', {}],
			['DELETE', '/api/players/Steve', {}],
			['POST', '/api/upgrade', {}],
			['POST', '/api/restart', {}],
			['POST', '/api/terminal', {}],
			['POST', '/api/asks', { kind: 'fund', mod: 'github:a/b' }],
			['POST', '/api/listings', { mod: 'gh:a/b' }],
			['PUT', '/api/stars/a/b', {}],
			['DELETE', '/api/stars/a/b', {}],
		];
		const HOSTILE = [
			['another site', { origin: 'https://evil.example' }, 403],
			['another port of this machine', { origin: 'http://localhost:3000' }, 403],
			['a null origin', { origin: 'null' }, 403],
			['no origin', {}, 403],
			['a rebound name', { host: 'evil.example:7460', origin: 'http://evil.example:7460' }, 403],
			[
				"a program on this machine, a sandboxed mod among them, naming this page's origin without the key",
				{ origin: ORIGIN, 'x-ender-key': undefined },
				403,
			],
			['a program on this machine guessing the key', { origin: ORIGIN, 'x-ender-key': 'cd'.repeat(32) }, 403],
			['a plain-text form from this page', { origin: ORIGIN, 'content-type': 'text/plain' }, 415],
			[
				'a url-encoded form from this page',
				{ origin: ORIGIN, 'content-type': 'application/x-www-form-urlencoded' },
				415,
			],
		];

		test("reaches a route for each from this machine's own page, which is what each refusal is measured against", async () => {
			const { jobs } = await fakeJobs(0);
			const quiet = async () => ({ code: 0, stdout: '[]', stderr: '' });
			const handle = serving({
				answer: webApi({
					jobs,
					run: quiet,
					publish: async () => ({ id: 'a', url: 'u', line: 'l', updated: false }),
					fileIssue: async () => ({ number: 1, url: 'u' }),
					account: async () => 'me',
					stars: { list: async () => [], set: async () => {} },
					trust: async () => {},
					builds: { allow: async () => true, diff: async () => '' },
					restart: async () => {},
					linkTerminal: async () => ({}),
					terminal: async () => ({ linked: true }),
					upgradedBy: async () => ({}),
				}),
				files: site,
				key: KEY,
			});
			const unrouted = [];

			for (const [method, path, body] of WRITES) {
				const response = await handle(
					new Request(`http://localhost:7460${path}`, {
						method,
						headers: {
							'content-type': 'application/json',
							host: 'localhost:7460',
							origin: ORIGIN,
							'x-ender-key': KEY,
						},
						body: JSON.stringify(body),
					}),
				);

				if ([403, 404, 415].includes(response.status)) unrouted.push(`${method} ${path} ${response.status}`);
			}

			expect(unrouted).toEqual([]);
		});

		for (const [what, headers, status] of HOSTILE) {
			test(`refuses each from ${what}, doing nothing`, async () => {
				const done = [];
				const { jobs, started } = await fakeJobs(0);
				const did =
					name =>
					async (...args) => (done.push([name, ...args]), { code: 0, stdout: '[]', stderr: '' });
				const handle = serving({
					answer: webApi({
						jobs,
						run: did('run'),
						publish: did('publish'),
						fileIssue: did('fileIssue'),
						stars: { list: did('stars.list'), set: did('stars.set') },
						trust: did('trust'),
						builds: { allow: did('builds.allow'), diff: did('builds.diff') },
						restart: did('restart'),
						linkTerminal: did('linkTerminal'),
						terminal: did('terminal'),
						upgradedBy: did('upgradedBy'),
					}),
					files: site,
					key: KEY,
				});

				for (const [method, path, body] of WRITES) {
					const response = await handle(
						new Request(`http://${headers.host ?? 'localhost:7460'}${path}`, {
							method,
							headers: Object.fromEntries(
								Object.entries({
									'content-type': 'application/json',
									host: 'localhost:7460',
									'x-ender-key': KEY,
									...headers,
								}).filter(([, value]) => value !== undefined),
							),
							body: JSON.stringify(body),
						}),
					);

					expect({ method, path, status: response.status }).toEqual({ method, path, status });
				}

				expect(done).toEqual([]);
				expect(started).toEqual([]);
			});
		}
	});

	test('runs one job on an instance at a time, and says which one holds it', async () => {
		let release;
		const jobs = jobRunner({
			command: args => args,
			directory: () => site,
			start: () => new Promise(resolve => (release = resolve)),
		});
		const api = webApi({ jobs });
		const launch = () => api(request('/api/instances/family/launch', { method: 'POST', origin: ORIGIN, body: '{}' }));

		expect((await launch()).status).toBe(202);

		const busy = await launch();

		expect(busy.status).toBe(409);
		expect((await busy.json()).error).toBe('family is busy: Playing family');

		release({ code: 1 });
		await Promise.all(jobs.list().map(job => job.finished));
		expect(jobs.list()[0]).toMatchObject({ state: 'failed', code: 1 });
		expect((await launch()).status).toBe(202);
	});

	test("publishes a list as a pack of only a pack's fields, and an instance through ender export", async () => {
		const published = [];
		const ran = [];
		const api = webApi({
			publish: async pack => {
				published.push(pack);

				return { id: 'abc', url: 'https://gist.github.com/abc', line: 'ender import gist:abc', updated: false };
			},
			run: async args => {
				ran.push(args);

				return { code: 0, stdout: '{"id":"def","updated":true,"left":[]}', stderr: '' };
			},
		});
		const post = (path, body) => api(request(path, { method: 'POST', origin: ORIGIN, body: JSON.stringify(body) }));
		const pack = { name: 'mine', minecraft: '26.3', loader: 'fabric', mods: ['gh:me/mod'] };

		expect((await (await post('/api/gists', { pack: { ...pack, extra: 'kept out' } })).json()).id).toBe('abc');
		expect(published).toEqual([pack]);
		expect((await post('/api/gists', { pack: { ...pack, mods: ['./evil.jar'] } })).status).toBe(400);
		expect((await post('/api/gists', { pack: { mods: [] } })).status).toBe(400);
		expect((await (await post('/api/instances/family/gist')).json()).updated).toBe(true);
		await post('/api/instances/family/gist', { fresh: true });
		expect(ran).toEqual([
			['export', 'family', '--gist', '--json'],
			['export', 'family', '--gist', '--json', '--new'],
		]);
	});

	test('serves the site built in as it serves one from a directory, and nothing outside it', async () => {
		const fromDirectory = await siteFiles(site);
		const module = await siteModule(site);
		const built = new Map(
			Object.entries(JSON.parse(module.slice('export default '.length, -2))).map(([path, data]) => [
				path,
				Buffer.from(data, 'base64'),
			]),
		);

		for (const files of [fromDirectory, built]) {
			expect([...files.keys()].toSorted()).toEqual(['@fontsource/font.woff2', 'index.html']);
			expect(servePage(files, '/').headers.get('content-type')).toStartWith('text/html');
			expect(servePage(files, '/').headers.get('cache-control')).toBe('no-cache');
			expect(servePage(files, '/@fontsource/font.woff2').headers.get('content-type')).toBe('font/woff2');
			expect(await servePage(files, '/mod/github/a/b').text()).toBe('<!doctype html><title>index</title>');
			expect(await servePage(files, '/../../etc/passwd').text()).toBe('<!doctype html><title>index</title>');
			expect(servePage(files, '/../../etc/passwd.txt')).toBeUndefined();
			expect(servePage(files, '/missing.js')).toBeUndefined();
		}
	});

	test('a checkout builds the index beside it for each start, and says so when that build fails', async () => {
		const index = await mkdtemp(join(tmpdir(), 'ender-web-index-'));

		try {
			expect(await buildSibling(index)).toBeUndefined();

			await Bun.write(
				join(index, 'package.json'),
				JSON.stringify({ scripts: { 'build:site': 'echo broken && exit 3' } }),
			);
			await expect(buildSibling(index)).rejects.toThrow('did not build: broken');

			const files = await siteFiles(undefined, { sibling: async () => site });

			expect(files.has('index.html')).toBe(true);
			expect(await siteFiles(undefined, { sibling: async () => undefined })).toBeUndefined();
		} finally {
			await rm(index, { recursive: true, force: true });
		}
	});

	test('refuses to embed a directory that is not a built site', async () => {
		const empty = await mkdtemp(join(tmpdir(), 'ender-web-empty-'));

		try {
			await expect(siteModule(empty)).rejects.toThrow('has no index.html');
		} finally {
			await rm(empty, { recursive: true, force: true });
		}
	});
});

describe('every line the page has ender run', () => {
	test('is a command ender declares, with flags its own parser takes, so a renamed flag cannot break the page alone', async () => {
		const ran = [];
		const { jobs, started } = await fakeJobs();
		const api = webApi({
			jobs,
			run: async args => {
				ran.push(args);

				return { code: 0, stdout: '{}', stderr: '' };
			},
		});
		// A job an instance at a time: each finishes before the next is sent, or it is answered busy
		const send = async (method, path, body) => {
			const answer = await api(
				request(path, { method, origin: ORIGIN, body: body === undefined ? undefined : JSON.stringify(body) }),
			);
			const { job } = answer.status === 202 ? await answer.clone().json() : {};

			if (job) await jobs.get(job.id).finished;

			return answer;
		};

		await api(request('/api/instances'));
		await api(request('/api/instances/family'));
		await api(request('/api/instances/family/support'));
		await api(request('/api/instances/family/crash'));
		await api(request('/api/instances/family/suggest'));
		await send('POST', '/api/instances/family/suggest', { mods: ['github:a/b', 'codeberg:c/d'] });
		await api(request('/api/instances/family/history'));
		await api(request('/api/instances/family/undo'));
		await send('POST', '/api/instances/family/undo');
		await api(request('/api/players'));
		await send('POST', '/api/players', { name: 'Steve' });
		await send('POST', '/api/players/Steve/use');
		await send('DELETE', '/api/players/Steve');
		await send('PUT', '/api/instances/family/player', { player: 'Steve' });
		await send('PUT', '/api/instances/family/player', { player: null });
		await send('POST', '/api/instances/family/gist');
		await send('POST', '/api/instances/family/gist', { fresh: true });
		await send('POST', '/api/sign-in');
		await send('POST', '/api/import', { source: 'gh:me/pack' });
		await send('POST', '/api/instances', { name: 'family', minecraft: '26.3', loader: 'fabric', specs: ['mr:sodium'] });
		await send('POST', '/api/instances/family/add', { specs: ['gh:me/mod'], build: true });
		await send('POST', '/api/instances/family/drop', { specs: ['gh:me/mod'] });
		await send('POST', '/api/instances/family/update');
		await send('POST', '/api/instances/family/launch', { update: true });
		await send('POST', '/api/instances/family/launch', { update: true, reviewed: true });
		await send('DELETE', '/api/instances/family');
		await send('POST', '/api/upgrade');
		await Promise.all(jobs.list().map(job => job.finished));

		const lines = [...ran, ...started];

		expect(lines.length).toBe(31);

		for (const argv of lines) {
			const line = commandLine(argv);

			expect(line.command, `ender ${argv.join(' ')} names no command`).toBeDefined();
			expect(line.unknownSubcommand, `ender ${argv.join(' ')} names no subcommand`).toBeUndefined();
			expect(typeof line.definition.run, `ender ${argv.join(' ')} has nothing to run`).toBe('function');
			expect(() => line.parse(), `ender ${argv.join(' ')} does not parse`).not.toThrow();
		}
	});
});

describe('stars', () => {
	test('are listed and set through the account ender signs in with, for an owner/repo and nothing else', async () => {
		const set = [];
		const api = webApi({
			stars: {
				list: async () => ['me/mod'],
				set: async (repository, starring) => {
					set.push([repository, starring]);
				},
			},
		});
		const send = (method, path) => api(request(path, { method, origin: ORIGIN, body: '{}' }));

		expect(await (await api(request('/api/stars', { origin: ORIGIN }))).json()).toEqual({ repositories: ['me/mod'] });
		expect((await send('PUT', '/api/stars/me/mod')).status).toBe(200);
		expect((await send('DELETE', '/api/stars/me/mod')).status).toBe(200);
		expect((await send('PUT', '/api/stars/../user')).status).toBe(404);
		expect((await send('PUT', '/api/stars/me/%2E%2E')).status).toBe(404);
		expect((await send('POST', '/api/stars/me/mod')).status).toBe(404);
		expect(set).toEqual([
			['me/mod', true],
			['me/mod', false],
		]);
	});

	test('say how to sign in when there is no account to keep them', async () => {
		const api = webApi({
			stars: {
				list: async () => {
					throw Object.assign(new Error('This needs a GitHub account'), { status: 401 });
				},
			},
		});
		const answer = await api(request('/api/stars', { origin: ORIGIN }));

		expect(answer.status).toBe(401);
		expect((await answer.json()).error).toContain('GitHub account');
	});

	test('are read from GitHub page by page, and a refusal says the token needs starring', async () => {
		const { setStar, starredRepositories } = await import('../src/stars');
		const asked = [];
		const fetcher = async (url, init) => {
			asked.push(`${init.method ?? 'GET'} ${url}`);

			if (url.includes('page=2')) return Response.json([{ full_name: 'b/two' }]);
			if (init.method === 'PUT') return Response.json({ message: 'Resource not accessible' }, { status: 403 });

			return Response.json([{ full_name: 'a/one' }], {
				headers: { link: '<https://api.github.com/user/starred?per_page=100&page=2>; rel="next"' },
			});
		};

		expect(await starredRepositories({ configured: 'token', fetcher })).toEqual(['a/one', 'b/two']);
		await expect(setStar('a/one', true, { configured: 'token', fetcher })).rejects.toThrow('allowed to star');
		expect(asked).toEqual([
			'GET https://api.github.com/user/starred?per_page=100',
			'GET https://api.github.com/user/starred?per_page=100&page=2',
			'PUT https://api.github.com/user/starred/a/one',
		]);
	});
});

describe('the signed-in account', () => {
	test('names its organizations as its own token sees them, and none when the token may not read them', async () => {
		const asked = [];
		const fetcher = async (url, { headers }) => {
			asked.push([url, headers.authorization]);

			return url.endsWith('/user/orgs?per_page=100')
				? Response.json([{ login: 'our-team' }, { login: 'Other' }])
				: new Response('', { status: 404 });
		};

		expect(await organizationsOf({ fetcher, configured: 'token' })).toEqual(['our-team', 'Other']);
		expect(asked).toEqual([['https://api.github.com/user/orgs?per_page=100', 'Bearer token']]);
		expect(
			await organizationsOf({ fetcher: async () => new Response('', { status: 403 }), configured: 'token' }),
		).toEqual([]);
		expect(
			await organizationsOf({
				fetcher: async () => {
					throw new Error('offline');
				},
				configured: 'token',
			}),
		).toEqual([]);
	});
});

describe('issues on the index', () => {
	test('are filed as the signed-in account for an ask or a pack, and only in the shapes the index reads', async () => {
		const filed = [];
		const api = webApi({
			account: async () => 'me',
			organizations: async () => ['our-team'],
			fileIssue: async (kind, answer) => {
				filed.push([kind, answer]);

				return { number: 7, url: 'https://github.com/fatlard1993/ender-index/issues/7' };
			},
		});
		const post = (path, body) => api(request(path, { method: 'POST', origin: ORIGIN, body: JSON.stringify(body) }));

		expect(await (await api(request('/api/account', { origin: ORIGIN }))).json()).toEqual({
			login: 'me',
			organizations: ['our-team'],
		});
		expect((await post('/api/asks', { kind: 'fund', mod: 'github:a/b' })).status).toBe(201);
		expect((await post('/api/asks', { kind: 'release', mod: 'gitlab:g/sub/p' })).status).toBe(201);
		expect(
			(await post('/api/listings', { pack: 'https://gist.github.com/me/0123456789ABCDEF0123456789abcdef/raw' })).status,
		).toBe(201);
		expect((await post('/api/listings', { pack: 'gh:me/pack' })).status).toBe(201);
		expect((await post('/api/asks', { kind: 'anything', mod: 'github:a/b' })).status).toBe(400);
		expect((await post('/api/asks', { kind: 'fund', mod: 'github:a/b\n### Pack' })).status).toBe(400);
		expect((await post('/api/asks', { kind: 'fund', mod: 'github:../b' })).status).toBe(400);
		expect((await post('/api/listings', { pack: 'https://example.com/pack' })).status).toBe(400);
		expect((await post('/api/listings', { mod: 'gh:me/mod' })).status).toBe(201);
		expect((await post('/api/listings', { mod: 'https://example.com/me/mod' })).status).toBe(400);
		expect((await post('/api/listings', { mod: 'me/mod\n### Pack' })).status).toBe(400);
		expect(filed).toEqual([
			['fund', 'github:a/b'],
			['release', 'gitlab:g/sub/p'],
			['pack', 'gist:0123456789abcdef0123456789abcdef'],
			['pack', 'gh:me/pack'],
			['mod', 'https://github.com/me/mod'],
		]);

		const again = webApi({ fileIssue: async () => ({ number: 7, url: 'https://github.com/x/7', before: true }) });
		const answer = await again(
			request('/api/asks', {
				method: 'POST',
				origin: ORIGIN,
				body: JSON.stringify({ kind: 'fund', mod: 'github:a/b' }),
			}),
		);

		expect(answer.status).toBe(200);
		expect(await answer.json()).toMatchObject({ before: true });
	});

	test("are written as the index's issue form writes them, under its title and labels", async () => {
		const { fileIndexIssue } = await import('../src/indexIssues');
		let asked;
		const result = await fileIndexIssue('fund', 'github:a/b', {
			configured: 'token',
			fetcher: async (url, init = {}) => {
				if (url.endsWith('/user')) return Response.json({ login: 'me' });
				if (init.method !== 'POST') return Response.json([]);

				asked = { url, ...init, body: JSON.parse(init.body) };

				return Response.json({ number: 7, html_url: 'https://github.com/x/7' }, { status: 201 });
			},
		});

		expect(asked.url).toBe('https://api.github.com/repos/fatlard1993/ender-index/issues');
		expect(asked.body).toEqual({
			title: "I would pay this mod's author",
			labels: ['interest', 'fund'],
			body: '### Mod\n\ngithub:a/b\n',
		});
		expect(result).toEqual({ number: 7, url: 'https://github.com/x/7' });
	});

	test('are not filed again by an account that filed the same one before, open or closed', async () => {
		const { fileIndexIssue } = await import('../src/indexIssues');
		const asked = [];
		const opened = [
			{
				number: 2,
				title: "I would pay this mod's author",
				body: '### Mod\n\ngithub:a/other',
				html_url: 'https://github.com/x/2',
			},
			{
				number: 3,
				title: "I would pay this mod's author",
				body: '### Mod\n\ngithub:a/b',
				html_url: 'https://github.com/x/3',
			},
		];
		const fetcher = async (url, init = {}) => {
			asked.push(`${init.method ?? 'GET'} ${url}`);

			if (url.endsWith('/user')) return Response.json({ login: 'me' });
			if (init.method !== 'POST') return Response.json(opened);

			return Response.json({ number: 9, html_url: 'https://github.com/x/9' }, { status: 201 });
		};

		expect(await fileIndexIssue('fund', 'github:a/b', { configured: 'token', fetcher })).toEqual({
			number: 3,
			url: 'https://github.com/x/3',
			before: true,
		});
		expect(asked).toContain(
			'GET https://api.github.com/repos/fatlard1993/ender-index/issues?creator=me&state=all&per_page=100',
		);
		expect(asked.some(line => line.startsWith('POST'))).toBe(false);
		expect((await fileIndexIssue('release', 'github:a/b', { configured: 'token', fetcher })).number).toBe(9);
	});

	test('a List a mod issue the index answered and closed is filed again, so a listed mod has its new release read; an open one is not', async () => {
		const { fileIndexIssue } = await import('../src/indexIssues');
		let state = 'closed';
		const fetcher = async (url, init = {}) => {
			if (url.endsWith('/user')) return Response.json({ login: 'me' });
			if (init.method !== 'POST')
				return Response.json([
					{ number: 3, state, title: 'List a mod', body: '### Mod\n\ngithub:a/b', html_url: 'https://github.com/x/3' },
				]);

			return Response.json({ number: 9, html_url: 'https://github.com/x/9' }, { status: 201 });
		};

		expect(await fileIndexIssue('mod', 'github:a/b', { configured: 'token', fetcher })).toEqual({
			number: 9,
			url: 'https://github.com/x/9',
		});
		state = 'open';
		expect(await fileIndexIssue('mod', 'github:a/b', { configured: 'token', fetcher })).toMatchObject({
			number: 3,
			before: true,
		});
	});
});

describe('publishing a gist', () => {
	const GIST_ID = 'aa5e1f0c9b2d4e6f8a1b3c5d7e9f0a2b';

	test('a secret gist holding ender.pack.json, under the account ender signs in with', async () => {
		const { publishPack } = await import('../src/gist');
		let asked;
		const result = await publishPack(
			{ name: 'family', minecraft: '26.3', loader: 'fabric', mods: ['mr:sodium'] },
			{
				configured: 'token',
				fetcher: async (url, init) => {
					asked = { url, ...init, body: JSON.parse(init.body) };

					return Response.json({ id: GIST_ID, html_url: `https://gist.github.com/${GIST_ID}` }, { status: 201 });
				},
			},
		);

		expect(asked.url).toBe('https://api.github.com/gists');
		expect(asked.headers.authorization).toBe('Bearer token');
		expect(asked.body.public).toBe(false);
		expect(JSON.parse(asked.body.files['ender.pack.json'].content).name).toBe('family');
		expect(result).toEqual({
			id: GIST_ID,
			url: `https://gist.github.com/${GIST_ID}`,
			line: `ender import gist:${GIST_ID}`,
			invite: `https://fatlard1993.github.io/ender-index/join?pack=gist:${GIST_ID}`,
			updated: false,
		});
	});

	test('updates the gist published before, so its followers get the change, and publishes anew when it is gone', async () => {
		const { publishPack } = await import('../src/gist');
		const asked = [];
		const answering = gone => async (url, init) => {
			asked.push(`${init.method} ${url}`);

			if (init.method === 'PATCH' && gone) return Response.json({ message: 'Not Found' }, { status: 404 });

			return Response.json({ id: gone ? 'new' : 'abc', html_url: 'https://gist.github.com/x' });
		};
		const pack = { name: 'family', minecraft: '26.3', loader: 'fabric', mods: [] };

		expect(await publishPack(pack, { id: 'abc', configured: 'token', fetcher: answering(false) })).toMatchObject({
			id: 'abc',
			updated: true,
		});
		expect(await publishPack(pack, { id: 'abc', configured: 'token', fetcher: answering(true) })).toMatchObject({
			id: 'new',
			updated: false,
		});
		expect(asked).toEqual([
			'PATCH https://api.github.com/gists/abc',
			'PATCH https://api.github.com/gists/abc',
			'POST https://api.github.com/gists',
		]);
	});

	test('says what GitHub refused, and what a token without the gist scope needs', async () => {
		const { publishPack } = await import('../src/gist');

		await expect(
			publishPack(
				{ minecraft: '26.3', loader: 'fabric', mods: [] },
				{ configured: 'token', fetcher: async () => Response.json({ message: 'Not Found' }, { status: 404 }) },
			),
		).rejects.toThrow('the token needs the gist scope');
		await expect(
			publishPack(
				{ minecraft: '26.3', loader: 'fabric', mods: [] },
				{
					configured: 'token',
					fetcher: async () => Response.json({ message: 'API rate limit exceeded' }, { status: 403 }),
				},
			),
		).rejects.toThrow(/^GitHub would not create the gist \(403: API rate limit exceeded\)$/);
	});
});

describe('jobs', () => {
	test('run let go, with what they print kept, and how they ended', async () => {
		const directory = await mkdtemp(join(tmpdir(), 'ender-jobs-'));

		try {
			const jobs = jobRunner({ command: args => [process.execPath, '-e', ...args], directory: () => directory });
			const good = await jobs.start(['console.log(":: one"); console.error("!! two")'], { title: 'good' });
			const bad = await jobs.start(['console.log("xx broke"); process.exit(3)'], { title: 'bad' });

			await Promise.all([good.finished, bad.finished]);

			expect(good).toMatchObject({ state: 'done', code: 0 });
			expect(await jobs.lines(good)).toEqual([':: one', '!! two']);
			expect(bad).toMatchObject({ state: 'failed', code: 3 });
			expect(await jobs.lines(bad, 0)).toEqual(['xx broke']);
		} finally {
			await rm(directory, { recursive: true, force: true });
		}
	});

	test('say so when the command could not start at all', async () => {
		const directory = await mkdtemp(join(tmpdir(), 'ender-jobs-'));

		try {
			const result = await detach(['/no/such/ender'], join(directory, 'x.log'));

			expect(result.code).toBe(127);
			expect(result.error).toContain('ENOENT');
		} finally {
			await rm(directory, { recursive: true, force: true });
		}
	});

	test(`keep the last ${KEPT_JOBS} that ended, and their logs`, async () => {
		const { jobs, directory } = await fakeJobs();

		try {
			for (let index = 0; index < KEPT_JOBS + 2; index++) await (await jobs.start([`${index}`], {})).finished;

			expect(jobs.list()).toHaveLength(KEPT_JOBS);
			expect(jobs.list().at(-1).log).toEndWith('.log');
			expect([...new Bun.Glob('*.log').scanSync({ cwd: directory })]).toHaveLength(KEPT_JOBS);
		} finally {
			await rm(directory, { recursive: true, force: true });
		}
	});
});

describe('listing a mod', () => {
	test("is asked for by the repository's link, however ender names it, on a host the index crawls", async () => {
		const { modLink } = await import('../src/indexIssues');

		expect(modLink('gh:me/mod')).toBe('https://github.com/me/mod');
		expect(modLink('me/mod.git')).toBe('https://github.com/me/mod');
		expect(modLink('cb:me/mod')).toBe('https://codeberg.org/me/mod');
		expect(modLink('gl:group/sub/mod')).toBe('https://gitlab.com/group/sub/mod');
		expect(modLink('https://GitHub.com/me/mod/')).toBe('https://github.com/me/mod');
		expect(modLink('mr:sodium')).toBeUndefined();
		expect(modLink('gh:me/../mod')).toBeUndefined();
		expect(modLink('https://example.com/me/mod')).toBeUndefined();
		expect(modLink('me/mod/extra')).toBeUndefined();
	});

	test("files the index's List a mod issue, and says when it was asked before or names nothing it can list", async () => {
		const { submit } = await import('../src/commands/mods');
		const filed = [];
		const file = async (kind, answer) => {
			filed.push([kind, answer]);

			return { number: 3, url: 'https://github.com/fatlard1993/ender-index/issues/3', before: filed.length > 1 };
		};

		expect(await submit({ positionals: ['gh:me/mod'], flags: {} }, { file })).toBe(0);
		expect(await submit({ positionals: ['gh:me/mod'], flags: {} }, { file })).toBe(0);
		expect(await submit({ positionals: ['mr:sodium'], flags: {} }, { file })).toBe(2);
		expect(filed).toEqual([
			['mod', 'https://github.com/me/mod'],
			['mod', 'https://github.com/me/mod'],
		]);
	});
});

describe('opened from a desktop icon', () => {
	test('a second start finds the ender web already answering, and nothing else passes for one', async () => {
		const answering = async () => Response.json({ version: '1.0.0' });

		expect(await enderAt(7460, answering)).toBe(true);
		expect(await enderAt(7460, async () => new Response('<html>someone else</html>'))).toBe(false);
		expect(await enderAt(7460, async () => new Response('', { status: 404 }))).toBe(false);
		expect(
			await enderAt(7460, async () => {
				throw new Error('refused');
			}),
		).toBe(false);
	});

	test('goes idle only once no page has asked for the whole wait and no job is running', () => {
		let clock = 0;
		let busy = false;
		const watch = idleWatch({ minutes: 15, busy: () => busy, now: () => clock });

		clock = 14 * 60_000;
		expect(watch.idle()).toBe(false);

		watch.seen();
		clock += 15 * 60_000 - 1;
		expect(watch.idle()).toBe(false);

		clock += 1;
		busy = true;
		expect(watch.idle()).toBe(false);

		busy = false;
		expect(watch.idle()).toBe(true);
	});

	test('a job runner is busy while any job it started runs', async () => {
		let finish;
		const directory = await mkdtemp(join(tmpdir(), 'ender-jobs-'));

		scratch.push(directory);
		const jobs = jobRunner({
			command: args => args,
			directory: () => directory,
			start: () =>
				new Promise(resolve => {
					finish = () => resolve({ code: 0 });
				}),
		});

		expect(jobs.busy()).toBe(false);

		const job = await jobs.start(['launch'], { title: 'Launching', instance: 'suite' });

		expect(jobs.busy()).toBe(true);
		finish();
		await job.finished;
		expect(jobs.busy()).toBe(false);
	});
});

describe('bringing ender up to date from the page', () => {
	test('says which ender this is, the newest, and who upgrades it', async () => {
		const api = webApi({ newest: async () => '9.9.9', upgradedBy: () => 'brew' });
		const { version } = await import('../package.json');

		expect(await (await api(request('/api/upgrade'))).json()).toEqual({
			current: version,
			latest: '9.9.9',
			how: 'brew',
			keptBy: 'Homebrew installed this ender; brew upgrade ender brings it up to date',
		});
	});

	test('still answers what it knows when GitHub does not', async () => {
		const api = webApi({
			newest: async () => {
				throw new Error('rate limited');
			},
			upgradedBy: () => 'self',
		});

		expect((await (await api(request('/api/upgrade'))).json()).error).toBe('rate limited');
	});

	test('upgrades itself as a job, and leaves Homebrew and a checkout to their own tools', async () => {
		const { jobs, started } = await fakeJobs();
		const self = webApi({ jobs, upgradedBy: () => 'self' });
		const response = await self(request('/api/upgrade', { method: 'POST', origin: ORIGIN }));

		expect(response.status).toBe(202);
		await jobs.get((await response.json()).job.id).finished;
		expect(started).toEqual([['upgrade']]);

		const brewed = webApi({ jobs, upgradedBy: () => 'brew' });
		const refused = await brewed(request('/api/upgrade', { method: 'POST', origin: ORIGIN }));

		expect(refused.status).toBe(409);
		expect((await refused.json()).error).toContain('brew upgrade ender');
	});

	test("says when a checkout's folder holds another commit or version than the one it started from", async () => {
		const { version } = await import('../package.json');
		let now = { commit: 'aaa', version };
		const api = webApi({
			newest: async () => '9.9.9',
			upgradedBy: () => 'checkout',
			startedFrom: { commit: 'aaa', version },
			checkout: async () => now,
		});
		const asked = async () => (await api(request('/api/upgrade'))).json();

		expect((await asked()).checkout).toEqual({ changed: false, version });

		now = { commit: 'bbb', version };
		expect((await asked()).checkout).toEqual({ changed: true, version });

		now = { commit: 'aaa', version: '9.9.9' };
		expect(await asked()).toEqual({
			current: version,
			latest: '9.9.9',
			how: 'checkout',
			keptBy: 'This ender runs from a checkout; git pull brings it up to date',
			checkout: { changed: true, version: '9.9.9' },
		});
	});

	test('says nothing of a checkout for an installed ender, or when git could not say where it started', async () => {
		const installed = webApi({
			newest: async () => '9.9.9',
			upgradedBy: () => 'self',
			checkout: () => expect.unreachable(),
		});
		const unknown = webApi({
			newest: async () => '9.9.9',
			upgradedBy: () => 'checkout',
			checkout: () => expect.unreachable(),
		});

		expect((await (await installed(request('/api/upgrade'))).json()).checkout).toBeUndefined();
		expect((await (await unknown(request('/api/upgrade'))).json()).checkout).toBeUndefined();
	});

	test("reads a checkout's commit and version, and nothing from a folder git does not know", async () => {
		const { checkoutNow } = await import('../src/commands/web');
		const { version } = await import('../package.json');
		const here = await checkoutNow();

		expect(here.commit).toMatch(/^[0-9a-f]{40}$/);
		expect(here.version).toBe(version);
		const elsewhere = await mkdtemp(join(tmpdir(), 'ender-not-a-checkout-'));

		try {
			expect(await checkoutNow(elsewhere)).toBeUndefined();
		} finally {
			await rm(elsewhere, { recursive: true, force: true });
		}
	});

	test('restarts as the new ender only once nothing the page started is running', async () => {
		let restarted = 0;
		const idle = webApi({ jobs: { busy: () => false }, restart: () => ++restarted });

		expect((await idle(request('/api/restart', { method: 'POST', origin: ORIGIN }))).status).toBe(200);
		for (let tried = 0; restarted === 0 && tried < 100; ++tried) await Bun.sleep(10);
		expect(restarted).toBe(1);

		const working = webApi({ jobs: { busy: () => true }, restart: () => ++restarted });

		expect((await working(request('/api/restart', { method: 'POST', origin: ORIGIN }))).status).toBe(409);
	});

	test('asks GitHub for the newest release at most every ten minutes, or at once when the page asks again', async () => {
		let asked = 0;
		let clock = 0;
		const newest = cached(
			async () => ++asked,
			10 * 60_000,
			() => clock,
		);

		await newest();
		clock = 9 * 60_000;
		await newest();
		expect(asked).toBe(1);
		await newest({ again: true });
		expect(asked).toBe(2);
		clock = 20 * 60_000;
		await newest();
		expect(asked).toBe(3);

		let again;
		const api = webApi({
			newest: async options => {
				again = options.again;

				return '9.9.9';
			},
			upgradedBy: () => 'self',
		});

		await api(request('/api/upgrade?again'));
		expect(again).toBe(true);
	});
});
