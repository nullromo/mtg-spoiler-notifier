import type {
    Card,
    Deck,
    DeckCard,
    DeckContent,
    Section,
} from '../../shared/types.ts';
import { picturedCards, readPictures } from '../../shared/decks.ts';
import { findFormat } from '../../shared/formats.ts';
import { sorted } from '../parts/deckOrder.ts';

// A deck that is being edited. If it has changes, it is also kept in the browser,
// so closing the page or losing the connection does not lose them
export type Draft = {
    candidates: string[];
    // the cards added while editing, which the saved deck knows nothing about
    cards: Record<string, Card>;
    content: DeckContent;
    startingCandidates: string[];
    version: number;
};

export const CANDIDATES = 'candidates';
export const COMMANDER = 'commander';
export const REMOVE = 'remove';

export const startDraft = (deck: Deck): Draft => {
    return {
        candidates: deck.candidates,
        cards: {},
        content: sorted(deck.content, deck.cards),
        startingCandidates: deck.candidates,
        version: deck.version,
    };
};

export const candidateChanges = (draft: Draft) => {
    return {
        candidatesAdded: draft.candidates.filter((name) => {
            return !draft.startingCandidates.includes(name);
        }),
        candidatesRemoved: draft.startingCandidates.filter((name) => {
            return !draft.candidates.includes(name);
        }),
    };
};

// The order of the cards in a section is not a change, because decks are sorted
// when they are shown
export const isChanged = (
    draft: Draft,
    deck: Pick<Deck, 'cards' | 'content'>,
) => {
    const { candidatesAdded, candidatesRemoved } = candidateChanges(draft);
    const cards = { ...deck.cards, ...draft.cards };
    return (
        candidatesAdded.length + candidatesRemoved.length > 0 ||
        JSON.stringify(sorted(draft.content, cards)) !==
            JSON.stringify(sorted(deck.content, cards))
    );
};

// New cards go first, where they are easy to see
const put = (cards: DeckCard[], card: DeckCard) => {
    return cards.some((existing) => {
        return existing.name === card.name;
    })
        ? cards.map((existing) => {
              return existing.name === card.name
                  ? {
                        ...existing,
                        quantity: Math.min(
                            existing.quantity + card.quantity,
                            999,
                        ),
                    }
                  : existing;
          })
        : [card, ...cards];
};

const changeGroup = (
    draft: Draft,
    group: string,
    change: (cards: DeckCard[]) => DeckCard[],
): Draft => {
    const { content } = draft;
    return {
        ...draft,
        content:
            group === COMMANDER
                ? { ...content, commander: change(content.commander) }
                : {
                      ...content,
                      sections: content.sections.map((section) => {
                          return section.id === group
                              ? { ...section, cards: change(section.cards) }
                              : section;
                      }),
                  },
    };
};

const addTo = (draft: Draft, group: string, card: DeckCard): Draft => {
    if (group === REMOVE) {
        return draft;
    }
    if (group === CANDIDATES) {
        return draft.candidates.includes(card.name)
            ? draft
            : { ...draft, candidates: [card.name, ...draft.candidates] };
    }
    return changeGroup(draft, group, (cards) => {
        return put(cards, card);
    });
};

export const addCards = (draft: Draft, group: string, cards: Card[]) => {
    return cards.reduce(
        (result, card) => {
            return addTo(result, group, { name: card.name, quantity: 1 });
        },
        {
            ...draft,
            cards: {
                ...draft.cards,
                ...Object.fromEntries(
                    cards.map((card) => {
                        return [card.name, card];
                    }),
                ),
            },
        },
    );
};

// Picking the ones that a deck has anyway leaves the choice to its commanders, so
// that a new commander is pictured too
export const setPictures = (draft: Draft, cards: Card[]): Draft => {
    const names = cards.map((card) => {
        return card.name;
    });
    const commanders = draft.content.commander.map((card) => {
        return card.name;
    });
    const usual = picturedCards(commanders, []);
    return {
        ...draft,
        cards: {
            ...draft.cards,
            ...Object.fromEntries(
                cards.map((card) => {
                    return [card.name, card];
                }),
            ),
        },
        content: {
            ...draft.content,
            pictures:
                JSON.stringify(names) === JSON.stringify(usual) ? [] : names,
        },
    };
};

export const moveCard = (
    draft: Draft,
    card: DeckCard,
    from: string,
    to: string,
): Draft => {
    if (from === to) {
        return draft;
    }
    const without =
        from === CANDIDATES
            ? {
                  ...draft,
                  candidates: draft.candidates.filter((name) => {
                      return name !== card.name;
                  }),
              }
            : changeGroup(draft, from, (cards) => {
                  return cards.filter((other) => {
                      return other.name !== card.name;
                  });
              });
    return addTo(without, to, card);
};

export const setQuantity = (
    draft: Draft,
    group: string,
    name: string,
    quantity: number,
) => {
    return changeGroup(draft, group, (cards) => {
        return cards.map((card) => {
            return card.name === name ? { ...card, quantity } : card;
        });
    });
};

export const addSection = (draft: Draft, inDeck: boolean): Draft => {
    const taken = draft.content.sections.map((section) => {
        return section.id;
    });
    let number = taken.length + 1;
    while (taken.includes(`s${number}`)) {
        number += 1;
    }
    return {
        ...draft,
        content: {
            ...draft.content,
            sections: [
                ...draft.content.sections,
                { cards: [], id: `s${number}`, inDeck, name: 'New section' },
            ],
        },
    };
};

// Trades places with the nearest section on the same side, because the ones that
// are in the deck are shown apart from the ones that are not
export const moveSection = (draft: Draft, id: string, step: -1 | 1): Draft => {
    const sections = [...draft.content.sections];
    const from = sections.findIndex((section) => {
        return section.id === id;
    });
    const moved = sections[from];
    if (moved === undefined) {
        return draft;
    }
    let to = from + step;
    while (
        sections[to] !== undefined &&
        sections[to]?.inDeck !== moved.inDeck
    ) {
        to += step;
    }
    const other = sections[to];
    if (other === undefined) {
        return draft;
    }
    sections[from] = other;
    sections[to] = moved;
    return { ...draft, content: { ...draft.content, sections } };
};

const storageKey = (deckID: string) => {
    return `draft ${deckID}`;
};

// Storage can be full or turned off, and editing works without it
export const keepDraft = (deckID: string, draft: Draft | null) => {
    try {
        if (draft === null) {
            localStorage.removeItem(storageKey(deckID));
        } else {
            localStorage.setItem(storageKey(deckID), JSON.stringify(draft));
        }
    } catch {
        // the draft is still in memory
    }
};

export const findDraft = (deckID: string, saved: DeckContent): Draft | null => {
    try {
        const text = localStorage.getItem(storageKey(deckID));
        if (text === null) {
            return null;
        }
        const draft = JSON.parse(text) as Draft;
        // drafts stay in the browser for any length of time, so parts of one
        // can be missing, and its format can be one that the site does not have
        const sections = draft.content.sections.map(
            (section: Omit<Section, 'inDeck'> & Partial<Section>) => {
                return { ...section, inDeck: section.inDeck ?? true };
            },
        );
        const {
            colors,
            format = saved.format,
            picture,
            pictures,
            ...rest
        } = draft.content as Partial<DeckContent> & {
            picture?: string | null;
        };
        const cards = Object.fromEntries(
            Object.entries(draft.cards).map(
                ([name, card]: [string, Card]): [string, Card] => {
                    const { banned = [] } = card as Partial<Card>;
                    return [name, { ...card, banned }];
                },
            ),
        );
        return {
            ...draft,
            cards,
            content: {
                ...(rest as DeckContent),
                colors: colors ?? [],
                format: findFormat(format),
                pictures: readPictures({ picture, pictures }) ?? saved.pictures,
                sections,
            },
        };
    } catch {
        return null;
    }
};
