/** The file the CurseForge app keeps an instance in, which pack makers commit to a repository as the pack. */
export const CURSEFORGE_INSTANCE = 'minecraftinstance.json';

/** How that file numbers a loader in `baseModLoader.type`, by CurseForge's own ModLoaderType. */
const LOADERS = { 1: 'forge', 4: 'fabric', 5: 'quilt', 6: 'neoforge' };

/** Where an instance keeps each thing it installs, by the CurseForge class in its `categoryClassID`. */
const CLASSES = { 6: 'mods', 12: 'resourcepacks', 6552: 'shaderpacks' };

/** CurseForge's number for a sha1 among a file's `hashes`. */
const SHA1 = 1;

/**
 * What a CurseForge instance file says: its name, game version and loader, and each mod, resource pack and shader pack
 * it installs by CurseForge project and file, with the file's sha1. One the app has turned off is `optional`. What is
 * neither, as a world or a data pack, is named in `leftOut`.
 */
export const curseforgeInstance = (source, { file = CURSEFORGE_INSTANCE } = {}) => {
	const instance = JSON.parse(source);

	if (typeof instance.gameVersion !== 'string') throw new Error(`${file} names no gameVersion`);

	const loader = LOADERS[instance.baseModLoader?.type];
	const installs = [];
	const leftOut = [];

	for (const addon of instance.installedAddons ?? []) {
		const kind = CLASSES[addon.categoryClassID];
		const installed = addon.installedFile ?? {};

		if (kind === undefined || installed.id === undefined) {
			leftOut.push(addon.name ?? `CurseForge project ${addon.addonID}`);
			continue;
		}

		const sha1 = (installed.hashes ?? []).find(hash => hash.type === SHA1)?.value;
		const onDisk = String(addon.fileNameOnDisk ?? installed.fileNameOnDisk ?? '');

		installs.push({
			kind,
			project: String(addon.addonID),
			file: String(installed.id),
			...(addon.name ? { name: addon.name } : {}),
			...(installed.fileName ? { fileName: installed.fileName } : {}),
			...(sha1 ? { sha1: sha1.toLowerCase() } : {}),
			...(onDisk.endsWith('.disabled') ? { optional: true } : {}),
		});
	}

	return {
		name: instance.name,
		...(instance.customAuthor ? { author: instance.customAuthor } : {}),
		minecraft: instance.gameVersion,
		loader: loader
			? {
					type: loader,
					...(instance.baseModLoader.forgeVersion ? { version: instance.baseModLoader.forgeVersion } : {}),
				}
			: { type: 'vanilla' },
		installs,
		leftOut,
	};
};
