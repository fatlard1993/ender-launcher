/** The file a CurseForge modpack export describes itself in, which pack makers also commit to a repository as the pack. */
export const CURSEFORGE_MANIFEST = 'manifest.json';

/** The loaders a manifest's `modLoaders[].id` can start with that ender runs. */
const LOADERS = ['fabric', 'quilt', 'forge', 'neoforge'];

/**
 * Whether parsed JSON is a CurseForge modpack manifest: its `manifestType` says so, or it has the `minecraft` block one
 * is read by. A file of this name is as often a web app's or a browser extension's, which has neither.
 */
export const isCurseforgeManifest = json =>
	json?.manifestType === 'minecraftModpack' || (typeof json?.minecraft === 'object' && json.minecraft !== null);

/**
 * What a CurseForge manifest says: its name, version and author, game version and loader, each file by CurseForge
 * project and file, `optional` for one marked `required: false`, and the folder its overrides are in. Undefined for a
 * file of this name that is not a CurseForge manifest at all.
 */
export const curseforgeManifest = (source, { file = CURSEFORGE_MANIFEST } = {}) => {
	const manifest = JSON.parse(source);

	if (!isCurseforgeManifest(manifest)) return undefined;

	const minecraft = manifest.minecraft?.version;

	if (typeof minecraft !== 'string') throw new Error(`${file} names no Minecraft version`);

	const primary =
		(manifest.minecraft.modLoaders ?? []).find(entry => entry.primary) ?? manifest.minecraft.modLoaders?.[0];
	// `fabric-0.19.5`: the loader name runs up to the first dash, the rest is its version, which may hold dashes too
	const identifier = String(primary?.id ?? '');
	const split = identifier.indexOf('-');
	const loader = split === -1 ? identifier : identifier.slice(0, split);
	const version = split === -1 ? undefined : identifier.slice(split + 1);

	return {
		...(manifest.name ? { name: manifest.name } : {}),
		...(manifest.version ? { version: String(manifest.version) } : {}),
		...(manifest.author ? { author: manifest.author } : {}),
		minecraft,
		loader: LOADERS.includes(loader) ? { type: loader, ...(version ? { version } : {}) } : { type: 'vanilla' },
		files: (manifest.files ?? [])
			.filter(entry => entry?.projectID !== undefined && entry.fileID !== undefined)
			.map(entry => ({
				project: String(entry.projectID),
				file: String(entry.fileID),
				...(entry.required === false ? { optional: true } : {}),
			})),
		overrides: manifest.overrides ?? 'overrides',
	};
};
