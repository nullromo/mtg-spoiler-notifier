import type { Card, Deck, DeckCard, DeckContent } from '../../shared/types.ts';

// A deck that is being edited. It is also kept in the browser, so closing the
// page or losing the connection does not lose the changes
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

const byName = (a: DeckCard, b: DeckCard) => {
    return a.name.localeCompare(b.name);
};

export const sorted = (content: DeckContent): DeckContent => {
    return {
        ...content,
        commander: [...content.commander].sort(byName),
        sections: content.sections.map((section) => {
            return { ...section, cards: [...section.cards].sort(byName) };
        }),
    };
};

export const startDraft = (deck: Deck): Draft => {
    return {
        candidates: deck.candidates,
        cards: {},
        content: sorted(deck.content),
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

export const addSection = (draft: Draft): Draft => {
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
                { cards: [], id: `s${number}`, name: 'New section' },
            ],
        },
    };
};

export const moveSection = (draft: Draft, id: string, step: -1 | 1): Draft => {
    const sections = [...draft.content.sections];
    const from = sections.findIndex((section) => {
        return section.id === id;
    });
    const [section] = sections.splice(from, 1);
    if (section !== undefined) {
        sections.splice(Math.max(from + step, 0), 0, section);
    }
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

export const findDraft = (deckID: string): Draft | null => {
    try {
        const text = localStorage.getItem(storageKey(deckID));
        return text === null ? null : (JSON.parse(text) as Draft);
    } catch {
        return null;
    }
};
