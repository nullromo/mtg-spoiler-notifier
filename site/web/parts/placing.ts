// Where things that float above the page go. Everything is in pixels from the top
// left corner of the window

type Size = { height: number; width: number };

const GAP = 6;
const MARGIN = 8;

// Puts a popup under the button that opened it, with their left sides lined up.
// It goes above the button when there is more room there, and it always stays in
// the window
export const placeUnder = (
    button: { bottom: number; left: number; top: number },
    popup: Size,
    page: Size,
) => {
    const below = button.bottom + GAP;
    const above = button.top - GAP - popup.height;
    const fits = below + popup.height + MARGIN <= page.height;
    const top =
        fits || button.top < page.height - button.bottom ? below : above;
    return {
        left: Math.max(
            Math.min(button.left, page.width - popup.width - MARGIN),
            MARGIN,
        ),
        top: Math.max(
            Math.min(top, page.height - popup.height - MARGIN),
            MARGIN,
        ),
    };
};

const EDGE = 70;
const FASTEST = 1100;

// How fast to scroll while something is held near an edge of the part that
// scrolls, in pixels per second. It is faster closer to the edge, and negative at
// the top
export const scrollSpeed = (
    y: number,
    { bottom, top }: { bottom: number; top: number },
) => {
    const past = Math.max(top + EDGE - y, 0) - Math.max(y - bottom + EDGE, 0);
    const part = Math.max(Math.min(past / EDGE, 1), -1);
    return part === 0 ? 0 : -part * FASTEST;
};
