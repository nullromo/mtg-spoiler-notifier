// The small pieces of math that all of the movement is made of

export const clamp = (value: number, least = 0, most = 1) => {
    return Math.min(most, Math.max(least, value));
};

// how far a time is between two others, from 0 to 1
export const part = (time: number, from: number, to: number) => {
    return clamp((time - from) / (to - from));
};

export const mix = (from: number, to: number, amount: number) => {
    return from + (to - from) * amount;
};

export const speedUp = (amount: number) => {
    return amount ** 3;
};

export const slowDown = (amount: number) => {
    return 1 - (1 - amount) ** 3;
};

export const burst = (amount: number) => {
    return amount >= 1 ? 1 : 1 - 2 ** (-10 * amount);
};

export const glide = (amount: number) => {
    return amount < 0.5 ? 4 * amount ** 3 : 1 - (-2 * amount + 2) ** 3 / 2;
};

// goes a little too far, and comes back
export const overshoot = (amount: number, much = 1.9) => {
    return 1 + (much + 1) * (amount - 1) ** 3 + much * (amount - 1) ** 2;
};

// Numbers from 0 to 1 that look random and are the same for every video
export const createRandom = (seed: number) => {
    let state = seed;
    return () => {
        state = (state + 0x6d2b79f5) | 0;
        let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
        mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
        return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
    };
};
