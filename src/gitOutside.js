/**
 * The environment without git's own variables. A git hook or a rebase sets GIT_DIR, GIT_WORK_TREE and their kin for
 * every git it runs, and they outrank `git -C`: a git ender starts for a folder it names must not take them.
 */
export const outsideGit = (env = process.env) =>
	Object.fromEntries(Object.entries(env).filter(([name]) => !name.startsWith('GIT_')));
