import { configRoot } from './paths';

const SERVICE = 'ender-launcher';

/** The system's own credential store, as Bun reaches it: the macOS Keychain, libsecret, Windows Credential Manager. */
export const systemStore = {
	get: name => Bun.secrets.get({ service: SERVICE, name }),
	set: (name, value) => Bun.secrets.set({ service: SERVICE, name, value }),
	delete: name => Bun.secrets.delete({ service: SERVICE, name }),
};

/** The store as it is called by name in what ender says. */
export const STORE_NAME =
	{ darwin: 'the macOS Keychain', win32: 'Windows Credential Manager' }[process.platform] ??
	'the Secret Service (libsecret)';

/**
 * A Secret Service that D-Bus has to start can keep a caller waiting until D-Bus gives up, which is longer than a
 * launch should wait to learn it has to keep its sign ins in a file.
 */
export const STORE_ANSWERS_WITHIN = 3000;

let store = systemStore;

const problems = new WeakMap();

/** Keeps secrets in `replacement` instead of the system's store, as tests do. */
export const useStore = replacement => {
	store = replacement;
};

const answered = (promise, doing) =>
	Promise.race([
		promise,
		new Promise((resolve, reject) => {
			setTimeout(
				() => reject(new Error(`it did not answer ${doing} within ${STORE_ANSWERS_WITHIN / 1000} seconds`)),
				STORE_ANSWERS_WITHIN,
			).unref?.();
		}),
	]);

const reason = error => error?.message || String(error);

/** Why the store cannot keep secrets, or undefined when it can: asked once of each store a process uses. */
export const storeProblem = () => {
	if (!problems.has(store)) {
		problems.set(
			store,
			answered(
				Promise.resolve().then(() => store.get(secretName('probe'))),
				'a first read',
			).then(() => undefined, reason),
		);
	}

	return problems.get(store);
};

/** One config folder's secrets apart from another's, so two ender homes on one machine keep their own. */
const secretName = what => `${what} (${configRoot()})`;

/**
 * Keeps `value` as `what` in the store and reads it back. Answers why it could not, or undefined once it is there:
 * a caller keeps its own copy until it hears undefined, so no secret is dropped on the way in.
 */
export const keepSecret = async (what, value) => {
	const problem = await storeProblem();

	if (problem) return problem;

	try {
		await answered(store.set(secretName(what), value), `keeping ${what}`);

		if ((await answered(store.get(secretName(what)), `reading ${what} back`)) !== value) {
			return `${what} read back from it was not what was kept`;
		}

		return undefined;
	} catch (error) {
		return reason(error);
	}
};

/** The secret kept as `what`; throws naming why it cannot be read, or that the store has none by that name. */
export const readSecret = async what => {
	const problem = await storeProblem();

	if (problem) throw new Error(`${STORE_NAME} could not be reached: ${problem}`);

	const value = await answered(store.get(secretName(what)), `reading ${what}`).catch(error => {
		throw new Error(`${STORE_NAME} would not give ${what}: ${reason(error)}`);
	});

	if (value === null || value === undefined) throw new Error(`${STORE_NAME} holds no ${what} any more`);

	return value;
};

/** Takes `what` out of the store; throws naming why when it could not. */
export const forgetSecret = async what => {
	const problem = await storeProblem();

	if (problem) throw new Error(`${STORE_NAME} could not be reached: ${problem}`);

	await answered(store.delete(secretName(what)), `forgetting ${what}`);
};
