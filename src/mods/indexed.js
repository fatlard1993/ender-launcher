import { checksumOf } from '../download';
import { detail, warn } from '../out';
import * as catalog from './catalog';
import { chooseAsset, nameFits, pickBuild } from './pick';
import { HOSTS, rank } from './rank';
import { allowanceOf, buildFromSource } from './source';
import { specFor } from './spec';

export { HOSTS } from './rank';

export const id = 'index';

export const label = 'Index';

const live = asset => asset.error === undefined && asset.gone === undefined;

/**
 * The repositories a jar's required mods come from, by the index, on whichever host. A required id it cannot place is
 * kept as `unplaced` with whoever claims it, for the caller to refuse or report; never dropped.
 */
export const dependenciesOf = async (entry, mods, context) => {
	const required = catalog.requiredIds(mods);

	if (required.length === 0) return { dependencies: [], unplaced: [] };

	// The index's providers.json where it publishes one, a fifth of the listing's size; the listing where it does not
	let table = await catalog.providers(context);
	let asked = false;
	const entries = table ? undefined : await catalog.listing(context);
	const found = new Map();
	const unplaced = [];
	const fits = { minecraft: context.minecraft, loader: context.loader };
	const requiring = { host: entry.source, repo: entry.id };

	for (const modId of required) {
		let placed = table
			? catalog.fromProviders(modId, table, requiring, fits)
			: { provider: catalog.providerOf(modId, entries, requiring, fits) };

		// A kept table up to a week old places what it can. An id it cannot is asked of the newest when a player adds mods,
		// and in an update of one a day old at most, unless such a table could not place it either within the week
		if (
			placed.provider === undefined &&
			table &&
			!asked &&
			(context.adding || !(await catalog.knownUnplaced(modId, context)))
		) {
			asked = true;
			table = (await catalog.providers(context, { within: context.adding ? 0 : catalog.LISTING_KEPT })) ?? table;
			placed = catalog.fromProviders(modId, table, requiring, fits);

			if (placed.provider === undefined) await catalog.rememberUnplaced(modId, context);
		}

		const { provider } = placed;

		if (provider === undefined) {
			unplaced.push({ modId, claimants: placed.claimants ?? catalog.claimantsOf(modId, entries, fits) });

			continue;
		}

		const host = provider.host ?? 'github';

		if (host !== entry.source || provider.repo !== entry.id) {
			found.set(`${host}:${provider.repo}`, { source: host, id: provider.repo });
		}
	}

	return { dependencies: [...found.values()], unplaced };
};

const declaresMinecraft = record =>
	record.releases.some(release =>
		release.assets.some(asset =>
			(asset.mods ?? []).some(mod => typeof mod.minecraft === 'string' && mod.minecraft !== ''),
		),
	);

/**
 * A jar whose own range says nothing usable is judged by the `mc<version>` in its file name, and without one is taken
 * only from a repository that never declares a game version on any jar: a library that runs on every version.
 */
export const fitOfAsset = (asset, record, { minecraft, loader }) => {
	const declared = catalog.fit(asset.mods, { minecraft, loader });

	if (declared !== 1 || minecraft === undefined) return declared;

	const named = nameFits(asset.name, minecraft);

	if (named !== undefined) return named ? 1 : 0;

	return declaresMinecraft(record) ? 0 : 1;
};

/**
 * Pick a build from the index's record of a repository: the release whose jar declares the instance's
 * loader and game version, read from the jar itself rather than guessed from its name. Undefined when
 * the record has nothing that fits, so the caller decides what that means.
 */
export const resolveFromRecord = async (record, entry, context) => {
	const { minecraft, loader, allowPrerelease } = context;
	const pattern = entry.asset && new RegExp(entry.asset, 'i');
	const fitOf = asset => fitOfAsset(asset, record, { minecraft, loader });
	const candidates = record.releases
		.filter(release => entry.version === undefined || release.tag === entry.version)
		.map(release => {
			const assets = release.assets.filter(asset => live(asset) && (!pattern || pattern.test(asset.name)));
			const best = Math.max(0, ...assets.map(fitOf));

			return {
				...release,
				best,
				fitting: assets.filter(asset => best > 0 && fitOf(asset) === best),
				channel: release.prerelease ? 'beta' : 'release',
				published: Date.parse(release.published),
			};
		})
		.filter(release => release.fitting.length > 0);

	if (candidates.length === 0) return undefined;

	const strongest = Math.max(...candidates.map(release => release.best));
	const release = pickBuild(
		candidates.filter(candidate => candidate.best === strongest),
		{ allowPrerelease },
	);
	const asset = chooseAsset(release.fitting, { minecraft, loader });

	if (asset.knownBad)
		throw new Error(
			`${entry.source}:${entry.id} ${release.tag} ${asset.name} is listed as known bad: ${asset.knownBad}`,
		);

	if (record.gone) {
		warn(
			`${entry.source}:${entry.id} was deleted or made private on ${HOSTS[entry.source] ?? entry.source} (seen ${record.gone}); a copy already installed keeps working, but it cannot be downloaded again or updated`,
		);
	}

	for (const replaced of asset.replaced ?? []) {
		warn(
			`${entry.source}:${entry.id} ${release.tag} ${asset.name} was replaced after it was published; the earlier jar was seen until ${replaced.until}`,
		);
	}

	detail(entry.source, `${entry.id} ${release.tag} -> ${asset.name} (from the index)`);

	return {
		source: entry.source,
		id: entry.id,
		name: `${entry.id} ${release.tag}`,
		version: release.tag,
		file: { filename: asset.name, url: asset.url, checksum: checksumOf(`sha256:${asset.sha256}`), size: asset.size },
		...(await dependenciesOf(
			entry,
			(asset.mods ?? []).filter(mod => catalog.loaderFits(mod.loader, loader)),
			context,
		)),
	};
};

/**
 * A repository with no release to install from, built from the commit the index found its source could build at, once
 * the player has allowed building it. Undefined when the index knows no source for it.
 */
export const resolveFromSource = async (record, entry, context) => {
	const { source } = record;

	if (source === undefined) return undefined;

	const key = `${entry.source}:${entry.id}`;
	const { minecraft, loader } = context;
	// Reached once no release fit: a repository with releases has them for other versions, one without has none at all.
	const lacks =
		record.releases.length > 0
			? `has no release for Minecraft ${minecraft ?? 'any version'} on ${loader ?? 'any loader'}`
			: 'has no built release';

	if ((source.mods ?? []).length > 0 && catalog.fit(source.mods, { minecraft, loader }) === 0) {
		throw new Error(
			`${key} ${lacks}, and its source builds for Minecraft ${source.minecraft ?? 'another version'} on ${source.loader ?? 'another loader'}`,
		);
	}

	const allowance = await allowanceOf(key);

	if (allowance === undefined && !context.buildMissing) {
		throw new Error(
			`${key} ${lacks}, only its source. Building it runs its gradle scripts on this machine with your permissions; ender add ${key} --build allows that, for these build scripts: when they change, ender shows what changed and asks again.`,
		);
	}

	const jar = await buildFromSource({
		host: entry.source,
		name: entry.id,
		commit: source.commit,
		minecraft: source.minecraft,
		allowance,
		allowing: context.buildMissing,
	});
	const short = source.commit.slice(0, 7);

	return {
		source: entry.source,
		id: entry.id,
		name: `${entry.id} ${short}`,
		version: source.commit,
		file: { filename: `${entry.id.split('/').at(-1)}-${short}.jar`, localPath: jar },
		...(await dependenciesOf(
			entry,
			(source.mods ?? []).filter(mod => catalog.loaderFits(mod.loader, loader)),
			context,
		)),
	};
};

/** Search the index: repositories whose own jars declare a loader and game version the instance can use. */
export const search = async (query, { minecraft, loader, limit = 10, index } = {}) =>
	rank(await catalog.listing({ index }, { fresh: true }), query, { minecraft, loader })
		.slice(0, limit)
		.map(({ entry, sharing, unproven, author }) => ({
			source: entry.host ?? 'github',
			id: entry.repo,
			name: [...new Set(entry.latest.mods.map(mod => mod.name ?? mod.id))].join(', ') || entry.repo,
			description: entry.description || entry.summary?.text,
			downloads: entry.stars ?? 0,
			stars: true,
			note: [
				[...new Set(entry.latest.mods.map(mod => mod.loader))].join('/'),
				entry.latest.capabilities.length > 0 ? `reaches ${entry.latest.capabilities.join(', ')}` : '',
				entry.replaced ? 'a release was changed after publishing' : '',
				author ? `by the author of ${author}` : '',
				sharing,
				unproven,
			]
				.filter(Boolean)
				.join(' · '),
		}));

/**
 * A source for a host the index crawls but ender has no API for: it resolves from the index record
 * or not at all, and says which.
 */
export const hosted = host => ({
	id: host,
	label: HOSTS[host],
	resolve: async (entry, context = {}) => {
		const record = await catalog.record(entry.id, context, host);

		if (record === undefined) {
			throw new Error(
				`${host}:${entry.id} is not in the index; "ender submit ${specFor(host, entry.id)}" has it listed within minutes`,
			);
		}

		const resolved =
			(await resolveFromRecord(record, entry, context)) ?? (await resolveFromSource(record, entry, context));

		if (resolved === undefined) {
			throw new Error(
				`${host}:${entry.id} has no release in the index for Minecraft ${context.minecraft ?? 'any version'} on ${context.loader ?? 'any loader'}`,
			);
		}

		return resolved;
	},
});
