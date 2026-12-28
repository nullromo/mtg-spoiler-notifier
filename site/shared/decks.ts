import type { Color, DeckContent, DeckSummary, Section } from './types.ts';

// a deck with no registered color identity fits every card
export const fits = (cardColors: Color[], deckColors: Color[] | null) => {
    return (
        deckColors === null ||
        cardColors.every((color) => {
            return deckColors.includes(color);
        })
    );
};

// Every deck starts with a section on each side
export const withDefaultSections = <T extends Omit<Section, 'id'>>(
    sections: T[],
): Array<Omit<Section, 'id'> | T> => {
    const has = (inDeck: boolean) => {
        return sections.some((section) => {
            return section.inDeck === inDeck;
        });
    };
    return [
        ...(has(true) ? [] : [{ cards: [], inDeck: true, name: 'Main' }]),
        ...sections,
        ...(has(false)
            ? []
            : [{ cards: [], inDeck: false, name: 'Maybeboard' }]),
    ];
};

// everything that is written down, including what is not in the deck
export const groupsOf = (content: DeckContent) => {
    return [
        content.commander,
        ...content.sections.map((section) => {
            return section.cards;
        }),
    ];
};

const cardsInDeck = (content: DeckContent) => {
    return [
        ...content.commander,
        ...content.sections.flatMap((section) => {
            return section.inDeck ? section.cards : [];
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
    return cardsInDeck(content).reduce((total, card) => {
        return total + card.quantity;
    }, 0);
};

// how many cards a change adds to a deck and how many it takes out. Moving a
// card between two sections that are in the deck is neither
export const deckChanges = (before: DeckContent, after: DeckContent) => {
    const count = (content: DeckContent) => {
        const counts = new Map<string, number>();
        cardsInDeck(content).forEach((card) => {
            counts.set(card.name, (counts.get(card.name) ?? 0) + card.quantity);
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

// where a deck has a card already, in words
export const whereIn = (deck: DeckSummary, name: string) => {
    const places = [
        ...(deck.cards.includes(name) ? ['the deck'] : []),
        ...deck.outside
            .filter((section) => {
                return section.cards.includes(name);
            })
            .map((section) => {
                return section.name;
            }),
        ...(deck.candidates.includes(name) ? ['the candidates'] : []),
    ];
    return places.length === 0 ? null : `In ${places.join(', ')}`;
};
