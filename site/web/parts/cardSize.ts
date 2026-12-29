// How large the pictures of a deck are. The browser keeps it, for every deck

const SMALLEST = 90;
const LARGEST = 400;
const KEY = 'card-size';

// where the slider starts, on its way from 0 to 100
export const START = 60;

// The narrowest that a picture can be, in pixels, for a place on the slider.
// Pictures grow to fill their row, so what changes is how many fit in it. Moving
// the slider by the same distance changes that by the same amount everywhere
export const cardWidth = (place: number) => {
    const part = place / 100;
    return Math.round(1 / ((1 - part) / SMALLEST + part / LARGEST));
};

export const keepCardSize = (place: number) => {
    try {
        localStorage.setItem(KEY, String(place));
    } catch {
        // the slider starts over on the next page
    }
};

export const findCardSize = () => {
    try {
        const place = Number.parseFloat(localStorage.getItem(KEY) ?? '');
        return place >= 0 && place <= 100 ? place : START;
    } catch {
        return START;
    }
};
