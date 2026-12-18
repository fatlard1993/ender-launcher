const HOUR = 3_600_000;

/** ender's own repository, which a check-in asks a player to star. */
export const ENDER_REPOSITORY = 'fatlard1993/ender-launcher';

/** The hours of play at which ender names the people who made an instance's mods, each mark once. */
export const THANK_AT = [10, 50, 100, 250, 500, 1000];

export const hoursOf = ms => Math.floor(ms / HOUR);

/** The highest mark a session passed in taking an instance's play from `before` to `after`; undefined when none. */
export const markPassed = (before, after) => THANK_AT.findLast(hours => before < hours * HOUR && after >= hours * HOUR);

/** Whether an instance has been played long enough for its card to name who made its mods. */
export const namesItsMakers = ms => ms >= THANK_AT[0] * HOUR;
