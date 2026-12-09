import { checksumOf, fetchJson, fetchWithRetry } from '../download';
import { modsOf } from './metadata';
import { pickBuild } from './pick';
import { fit } from './rank';

const API = 'https://api.modrinth.com/v2';

export const id = 'modrinth';

export const label = 'Modrinth';

const facets = ({ minecraft, loader }) => {
	const built = [['project_type:mod']];

	if (loader) built.push([`categories:${loader}`]);
	if (minecraft) built.push([`versions:${minecraft}`]);

	return encodeURIComponent(JSON.stringify(built));
};

/**
 * The Modrinth versions that are these very files, by their SHA-1: hash -> { project, version }. A file Modrinth does
 * not have is left out.
 */
export const versionsByHash = async hashes => {
	if (hashes.length === 0) return new Map();

	const found = await fetchJson(`${API}/version_files`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ hashes, algorithm: 'sha1' }),
	});

	return new Map(
		Object.entries(found).map(([hash, version]) => [
			hash.toLowerCase(),
			{ project: version.project_id, version: version.id },
		]),
	);
};

export const search = async (query, { minecraft, loader, limit = 10 } = {}) => {
	const url = `${API}/search?query=${encodeURIComponent(query)}&limit=${limit}&facets=${facets({ minecraft, loader })}`;
	const { hits } = await fetchJson(url);

	return hits.map(hit => ({
		source: id,
		id: hit.slug,
		name: hit.title,
		description: hit.description,
		downloads: hit.downloads,
		sides: { client: hit.client_side, server: hit.server_side },
	}));
};

/** How many of a project's newest builds are opened to read the game versions their jars declare. */
const DECLARED_TRIES = 3;

const asBuild = version => ({
	...version,
	channel: version.version_type,
	published: Date.parse(version.date_published),
});

const primaryFile = version => version.files.find(candidate => candidate.primary) ?? version.files[0];

/**
 * The newest of a project's builds for the loader whose jar declares the instance's game version, when Modrinth tags
 * none for it: a mod that runs unchanged on a new release often goes without a tag for it, and the loader goes by the jar.
 * Only a declared range that includes the version counts; a jar declaring none is not taken on trust.
 */
const declaredFit = async (entry, { minecraft, loader, allowPrerelease }) => {
	const query = new URLSearchParams();

	if (loader) query.set('loaders', JSON.stringify([loader]));

	const all = (await fetchJson(`${API}/project/${entry.id}/version?${query}`)).map(asBuild);
	const named =
		entry.version && all.filter(version => version.version_number === entry.version || version.id === entry.version);
	const pool = named || all;
	const tries = [];

	for (let left = [...pool]; tries.length < DECLARED_TRIES && left.length > 0;) {
		const next = pickBuild(left, { allowPrerelease });

		tries.push(next);
		left = left.filter(version => version !== next);
	}

	for (const version of tries) {
		const response = await fetchWithRetry(primaryFile(version).url);
		const mods = modsOf(Buffer.from(await response.arrayBuffer()));

		if (fit(mods, { minecraft, loader }) === 2) return version;
	}

	return undefined;
};

/** Newest release of a project that matches the instance, or a named version when one is pinned. */
export const resolve = async (entry, { minecraft, loader, allowPrerelease }) => {
	const query = new URLSearchParams();

	if (loader) query.set('loaders', JSON.stringify([loader]));
	if (minecraft) query.set('game_versions', JSON.stringify([minecraft]));

	const versions = await fetchJson(`${API}/project/${entry.id}/version?${query}`).catch(error => {
		if (error.status === 404)
			throw new Error(`modrinth:${entry.id} is not a Modrinth project; ender search finds what it is called`);

		throw error;
	});

	const declared =
		versions.length === 0 && minecraft ? await declaredFit(entry, { minecraft, loader, allowPrerelease }) : undefined;

	if (versions.length === 0 && declared === undefined) {
		throw new Error(
			`modrinth:${entry.id} has no build for Minecraft ${minecraft ?? 'any version'} on ${loader ?? 'any loader'}`,
		);
	}

	const picked =
		declared ??
		(entry.version
			? versions.find(version => version.version_number === entry.version || version.id === entry.version)
			: pickBuild(versions.map(asBuild), { allowPrerelease }));

	if (picked === undefined) throw new Error(`modrinth:${entry.id} has no version "${entry.version}"`);

	const file = primaryFile(picked);

	return {
		source: id,
		id: entry.id,
		name: picked.name,
		version: picked.version_number,
		file: {
			filename: file.filename,
			url: file.url,
			checksum: checksumOf(file.hashes?.sha1),
			size: file.size,
		},
		dependencies: (picked.dependencies ?? [])
			.filter(dependency => dependency.dependency_type === 'required' && dependency.project_id)
			.map(dependency => ({ source: id, id: dependency.project_id })),
	};
};
