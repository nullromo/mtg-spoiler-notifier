import type { Card } from '../../shared/types.ts';

// The cards that the pages have shown so far, by the names that the pages use
// for them, so that pointing at one does not have to wait for the server
const known = new Map<string, Card>();

export const know = (cards: Record<string, Card>) => {
    Object.entries(cards).forEach(([name, card]) => {
        known.set(name, card);
    });
};

export const findKnown = (name: string) => {
    return known.get(name);
};
