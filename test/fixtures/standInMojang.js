const META = JSON.stringify({ javaVersion: { majorVersion: 25 } });
const ENTRY = {
	id: '26.4',
	url: 'https://piston-meta.mojang.com/26.4.json',
	sha1: new Bun.CryptoHasher('sha1').update(META).digest('hex'),
};

/** Loaded before ender in a process of its own, so a start there asks the network for nothing. */
globalThis.fetch = async asked => {
	const url = String(asked.url ?? asked);

	if (url.endsWith('version_manifest_v2.json'))
		return Response.json({ latest: { release: '26.4' }, versions: [ENTRY] });
	if (url === ENTRY.url) return new Response(META);

	throw new Error(`A test asked for ${url}`);
};
