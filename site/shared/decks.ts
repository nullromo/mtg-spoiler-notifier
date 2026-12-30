import type {
    Card,
    Color,
    DeckContent,
    DeckSummary,
    Section,
} from './types.ts';

// a deck without any colors is colorless
export const fits = (cardColors: Color[], deckColors: Color[]) => {
    return cardColors.every((color) => {
        return deckColors.includes(color);
    });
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

// Puts names of cards in the order that decks are read in: the cheapest first, and
// by name among cards that cost the same. Cards that nothing is known about go
// last
export const readingOrder = (cards: Record<string, Card>) => {
    const manaValue = (name: string) => {
        return cards[name]?.manaValue ?? Number.MAX_SAFE_INTEGER;
    };
    return (a: string, b: string) => {
        return manaValue(a) - manaValue(b) || a.localeCompare(b);
    };
};

// Enough for two commanders and a companion
export const MOST_PICTURES = 3;

// The cards whose pictures stand for a deck, which are its commanders until its
// owner picks some
export const picturedCards = (commanders: string[], picked: string[]) => {
    return picked.length > 0 ? picked : commanders.slice(0, MOST_PICTURES);
};

// Pages and drafts that have been open for a long time have one picture or null
// instead of a list, or do not know about pictures at all
export const readPictures = ({
    picture,
    pictures,
}: {
    picture?: string | null | undefined;
    pictures?: string[] | undefined;
}) => {
    if (pictures !== undefined || picture === undefined) {
        return pictures;
    }
    return picture === null ? [] : [picture];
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
