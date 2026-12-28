import type { InboxCard } from '../../shared/types.ts';

// The inbox as the page shows it, in the order the server lists it: first the
// cards that were not skipped, and then the skipped ones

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

// The card to show once this one is done
export const nextAfter = (cards: InboxCard[], name: string) => {
    return cardBelow(cards, name) ?? without(cards, name)[0] ?? null;
};

export const skip = (cards: InboxCard[], card: InboxCard) => {
    return [...without(cards, card.name), { ...card, skipped: true }];
};

// Puts a card back above the one that was below it. If that one is gone too,
// the card goes to the end of the ones it belongs with
export const putBack = (
    cards: InboxCard[],
    card: InboxCard,
    below: string | null,
) => {
    const others = without(cards, card.name);
    const position = below === null ? -1 : indexOf(others, below);
    const firstSkipped = others.findIndex((other) => {
        return other.skipped;
    });
    const end =
        card.skipped || firstSkipped === -1 ? others.length : firstSkipped;
    const index =
        position === -1 || (!card.skipped && position > end) ? end : position;
    return [...others.slice(0, index), card, ...others.slice(index)];
};
