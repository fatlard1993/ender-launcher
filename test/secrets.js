/** A credential store held in memory, as the system's would hold it: `kept` is every secret in it, by name. */
export const memoryStore = () => {
	const kept = new Map();

	return {
		kept,
		get: async name => kept.get(name) ?? null,
		set: async (name, value) => {
			kept.set(name, value);
		},
		delete: async name => kept.delete(name),
	};
};

/** A store that cannot be reached, as a headless Linux box with no Secret Service has, saying `why`. */
export const unreachableStore = (why = 'libsecret not available') => {
	const refuse = async () => {
		throw new Error(why);
	};

	return { get: refuse, set: refuse, delete: refuse };
};
