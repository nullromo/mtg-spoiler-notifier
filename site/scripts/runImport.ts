import { normalizeName } from '../shared/cardNames.ts';
import { deckSize, withDefaultSections } from '../shared/decks.ts';
import type {
    Color,
    Deck,
    DeckCard,
    DeckContent,
    DeckSummary,
    MatchResult,
    Section,
} from '../shared/types.ts';
import type { SheetDeck } from './sheet.ts';

// Makes a deck for every column of the sheet and every deck from another site.
// Entries that are cards become candidates, and everything else is written into
// the notes of the deck so that nothing is dropped

export type Call = <T>(
    method: string,
    path: string,
    body?: unknown,
) => Promise<T>;

// a deck from another site
export type ListedDeck = {
    colors: Color[] | null;
    // the deck's name in the sheet, if it is different
    column: string | null;
    commander: DeckCard[];
    name: string;
    notes: string;
    primer: string;
    sections: Array<Omit<Section, 'id'>>;
};

type Options = {
    // what to read instead of an entry
    corrections: Record<string, string>;
    // without this, nothing is changed on the site
    create: boolean;
    decks: ListedDeck[];
    log: (line: string) => void;
    sheet: SheetDeck[];
};

// the site does not look up names that are longer than this
const LONGEST_NAME = 300;
// few enough for the site to find a suggestion for every misspelled one
const NAMES_AT_ONCE = 200;

// how many of each card a deck has in each of its parts
const countAll = (
    deck: Pick<DeckContent, 'commander'> & {
        sections: Array<Omit<Section, 'id'>>;
    },
) => {
    const counts: Record<string, number> = {};
    const add = (part: string, cards: DeckCard[]) => {
        cards.forEach(({ name, quantity }) => {
            const key = `${part}: ${name}`;
            counts[key] = (counts[key] ?? 0) + quantity;
        });
    };
    add('Commander', deck.commander);
    deck.sections.forEach((section, index) => {
        add(
            `${index} ${section.name}${section.inDeck ? '' : ' (not in the deck)'}`,
            section.cards,
        );
    });
    return counts;
};

export const runImport = async (call: Call, options: Options) => {
    const { corrections, create, decks, log, sheet } = options;

    const entries = [
        ...new Set(
            sheet.flatMap((deck) => {
                return deck.entries;
            }),
        ),
    ];
    const correct = (entry: string) => {
        return Object.hasOwn(corrections, entry)
            ? (corrections[entry] ?? '').trim()
            : entry;
    };
    const lookups = [
        ...new Set(
            [
                ...entries.map(correct),
                ...decks.flatMap((deck) => {
                    return [
                        ...deck.commander,
                        ...deck.sections.flatMap((section) => {
                            return section.cards;
                        }),
                    ].map((card) => {
                        return card.name;
                    });
                }),
            ].filter((name) => {
                return name !== '' && name.length <= LONGEST_NAME;
            }),
        ),
    ];
    const names: Record<string, string> = {};
    const suggestions: Record<string, string> = {};
    for (let at = 0; at < lookups.length; at += NAMES_AT_ONCE) {
        const result = await call<MatchResult>('POST', '/cards/match', {
            names: lookups.slice(at, at + NAMES_AT_ONCE),
        });
        Object.assign(names, result.names);
        result.unmatched.forEach(({ suggestion, text }) => {
            if (suggestion !== null) {
                suggestions[text] = suggestion;
            }
        });
    }
    const find = (name: string) => {
        return Object.hasOwn(names, name) ? names[name] : undefined;
    };
    const cardFor = (entry: string) => {
        return find(correct(entry));
    };

    const plans: Array<{ deck?: ListedDeck; row?: SheetDeck }> = sheet.map(
        (row) => {
            const matching = decks.filter((deck) => {
                return (
                    normalizeName(deck.column ?? deck.name) ===
                    normalizeName(row.name)
                );
            });
            if (matching.length > 1) {
                throw new Error(`Two decks belong to the column ${row.name}.`);
            }
            const [deck] = matching;
            return deck === undefined ? { row } : { deck, row };
        },
    );
    decks.forEach((deck) => {
        const planned = plans.some((plan) => {
            return plan.deck === deck;
        });
        if (!planned && deck.column !== null) {
            throw new Error(`The sheet has no column ${deck.column}.`);
        }
        if (!planned) {
            plans.push({ deck });
        }
    });

    const existing = new Set(
        (await call<DeckSummary[]>('GET', '/decks')).map((deck) => {
            return deck.name;
        }),
    );
    let created = 0;
    for (const { deck, row } of plans) {
        const name = deck?.name ?? row?.name ?? '';
        const candidates: string[] = [];
        const notes: string[] = [];
        (row?.entries ?? []).forEach((entry) => {
            const card = cardFor(entry);
            if (card === undefined) {
                notes.push(entry);
            } else if (!candidates.includes(card)) {
                candidates.push(card);
            }
        });
        if (deck !== undefined && deck.notes !== '') {
            notes.push(deck.notes);
        }
        const match = (cards: DeckCard[]) => {
            return cards.flatMap((card) => {
                const found = find(card.name);
                if (found === undefined) {
                    notes.push(
                        `Not found while importing: ${card.quantity} ${card.name}`,
                    );
                    return [];
                }
                return [{ name: found, quantity: card.quantity }];
            });
        };
        const content: DeckContent = {
            colors: row?.colors ?? deck?.colors ?? [],
            commander: match(deck?.commander ?? []),
            format: null,
            name,
            notes: '',
            picture: null,
            primer: deck?.primer ?? '',
            sections: withDefaultSections(
                (deck?.sections ?? []).map((section) => {
                    return { ...section, cards: match(section.cards) };
                }),
            ).map((section, index) => {
                return { ...section, id: `s${index + 1}` };
            }),
        };
        content.notes = notes.join('\n');
        const summary = [
            `${name}${row === undefined || row.name === name ? '' : ` (${row.name})`}: ${
                deck === undefined
                    ? 'no deck list'
                    : `${deckSize(content)} cards`
            }`,
            `${candidates.length} candidates`,
            `${notes.length} notes`,
            ...(content.primer === '' ? [] : ['a primer']),
        ].join(', ');
        if (existing.has(name)) {
            log(`${summary}. Skipped, because you already have this deck.`);
            continue;
        }
        log(summary);
        if (!create) {
            continue;
        }
        const { id } = await call<{ id: string }>('POST', '/decks', {
            candidates,
            content,
        });
        created += 1;

        // read back what was stored, and look for everything in it
        const stored = await call<Deck>('GET', `/decks/${id}`);
        const wanted = countAll(content);
        const counts = countAll(stored.content);
        const lines = stored.content.notes.split('\n');
        const lost = [
            ...(row?.entries ?? []).filter((entry) => {
                const card = cardFor(entry);
                return card === undefined
                    ? !entry.split('\n').every((line) => {
                          return lines.includes(line);
                      })
                    : !stored.candidates.includes(card);
            }),
            ...Object.keys(wanted).filter((key) => {
                return wanted[key] !== counts[key];
            }),
            ...(stored.content.primer === content.primer ? [] : ['The primer']),
            ...(stored.content.notes === content.notes ? [] : ['The notes']),
        ];
        if (lost.length > 0) {
            throw new Error(
                `${name} was created without these entries:\n${lost.join('\n')}`,
            );
        }
    }

    const notCards = entries.filter((entry) => {
        return cardFor(entry) === undefined;
    });
    log('');
    log(
        `${plans.length} decks. ${entries.length - notCards.length} different entries are cards, and ${notCards.length} go into notes.`,
    );
    log(
        create
            ? `Created ${created} decks, and found everything in them.`
            : 'Nothing was changed. Add --create to make the decks.',
    );
    return {
        // entries that look like a misspelled card
        misspellings: Object.fromEntries(
            notCards.flatMap((entry) => {
                const suggestion = suggestions[correct(entry)];
                return suggestion === undefined ? [] : [[entry, suggestion]];
            }),
        ),
    };
};
