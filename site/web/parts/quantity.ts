import { MOST_COPIES } from '../../shared/deckText.ts';

// The quantity that somebody meant by what they left in a box. An empty box
// keeps the one from before
export const readQuantity = (text: string, before: number) => {
    const typed = Math.round(Number(text));
    return text.trim() === '' || Number.isNaN(typed)
        ? before
        : Math.min(Math.max(typed, 1), MOST_COPIES);
};
