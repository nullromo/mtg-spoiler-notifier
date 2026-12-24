import type { Color, DeckContent } from './types.ts';

// a deck with no registered color identity fits every card
export const fits = (cardColors: Color[], deckColors: Color[] | null) => {
    return (
        deckColors === null ||
        cardColors.every((color) => {
            return deckColors.includes(color);
        })
    );
};

export const groupsOf = (content: DeckContent) => {
    return [
        content.commander,
        ...content.sections.map((section) => {
            return section.cards;
        }),
    ];
};

export const deckNames = (content: DeckContent) => {
    return [
        ...new Set(
            groupsOf(content)
                .flat()
                .map((card) => {
                    return card.name;
                }),
        ),
    ];
};

export const deckSize = (content: DeckContent) => {
    return groupsOf(content)
        .flat()
        .reduce((total, card) => {
            return total + card.quantity;
        }, 0);
};

// how many cards a change adds to a deck and how many it takes out. Moving a
// card between sections is neither
export const deckChanges = (before: DeckContent, after: DeckContent) => {
    const count = (content: DeckContent) => {
        const counts = new Map<string, number>();
        groupsOf(content)
            .flat()
            .forEach((card) => {
                counts.set(
                    card.name,
                    (counts.get(card.name) ?? 0) + card.quantity,
                );
            });
        return counts;
    };
    const old = count(before);
    const current = count(after);
    let added = 0;
    let cut = 0;
    new Set([...old.keys(), ...current.keys()]).forEach((name) => {
        const change = (current.get(name) ?? 0) - (old.get(name) ?? 0);
        added += Math.max(change, 0);
        cut += Math.max(-change, 0);
    });
    return { added, cut };
};
