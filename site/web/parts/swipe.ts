// Where a finger that moved this far sideways, in pixels, wanted to go. A short
// and fast flick is enough, and a slow push has to go farther. Pushing to the
// left brings in what comes next
export const swipeOf = (distance: number, milliseconds: number) => {
    const far = Math.abs(distance);
    const flick = far > 24 && far / Math.max(milliseconds, 1) > 0.4;
    if (far <= 70 && !flick) {
        return null;
    }
    return distance < 0 ? 'next' : 'previous';
};
