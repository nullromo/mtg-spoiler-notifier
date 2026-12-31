import type { InboxCard } from '../../shared/types.ts';

// The inbox as the page shows it, in the order the server lists it

const indexOf = (cards: InboxCard[], name: string) => {
    return cards.findIndex((card) => {
        return card.name === name;
    });
};

export const without = (cards: InboxCard[], name: string) => {
    return cards.filter((card) => {
        return card.name !== name;
    });
};

export const cardBelow = (cards: InboxCard[], name: string) => {
    const index = indexOf(cards, name);
    return index === -1 ? null : (cards[index + 1] ?? null);
};

export const cardAbove = (cards: InboxCard[], name: string) => {
    return cards[indexOf(cards, name) - 1] ?? null;
};

// The card to show after this one has been reviewed. The first card comes after the last one
export const nextAfter = (cards: InboxCard[], name: string) => {
    return cardBelow(cards, name) ?? without(cards, name)[0] ?? null;
};

// Puts a card back above the one that was below it, or at the end if that one
// is gone
export const putBack = (
    cards: InboxCard[],
    card: InboxCard,
    below: string | null,
) => {
    const others = without(cards, card.name);
    const position = below === null ? -1 : indexOf(others, below);
    const index = position === -1 ? others.length : position;
    return [...others.slice(0, index), card, ...others.slice(index)];
};
