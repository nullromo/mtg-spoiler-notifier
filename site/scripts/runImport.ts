import { normalizeName } from '../shared/cardNames.ts';
import type {
    Deck,
    DeckSummary,
    MatchResult,
    ParsedDeck,
} from '../shared/types.ts';
import type { SheetDeck } from './sheet.ts';

// Makes a deck for every column of the sheet and every exported deck list.
// Entries that are cards become candidates, and everything else is written into
// the notes of the deck so that nothing is dropped

export type Call = <T>(
    method: string,
    path: string,
    body?: unknown,
) => Promise<T>;

export type DeckFile = { name: string; text: string };

type Options = {
    // what to read instead of an entry
    corrections: Record<string, string>;
    // without this, nothing is changed on the site
    create: boolean;
    files: DeckFile[];
    log: (line: string) => void;
    sheet: SheetDeck[];
};

// the site does not look up names that are longer than this
const LONGEST_NAME = 300;
// few enough for the site to find a suggestion for every misspelled one
const NAMES_AT_ONCE = 200;

// The file with the name of the deck, or else the only file whose name
// contains it
const findFile = (deck: SheetDeck, files: DeckFile[]) => {
    const wanted = normalizeName(deck.name);
    const same = files.find((file) => {
        return normalizeName(file.name) === wanted;
    });
    const containing = files.filter((file) => {
        return ` ${normalizeName(file.name)} `.includes(` ${wanted} `);
    });
    return same ?? (containing.length === 1 ? containing[0] : undefined);
};

export const runImport = async (call: Call, options: Options) => {
    const { corrections, create, files, log, sheet } = options;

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
            entries.map(correct).filter((name) => {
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
    const cardFor = (entry: string) => {
        const name = correct(entry);
        return Object.hasOwn(names, name) ? names[name] : undefined;
    };

    const used = new Set<DeckFile>();
    const plans = sheet.map((deck) => {
        const file = findFile(deck, files);
        if (file !== undefined) {
            if (used.has(file)) {
                throw new Error(`Two decks match the file ${file.name}.`);
            }
            used.add(file);
        }
        return { ...deck, file };
    });
    files.forEach((file) => {
        if (!used.has(file)) {
            plans.push({ colors: null, entries: [], file, name: file.name });
        }
    });

    const existing = new Set(
        (await call<DeckSummary[]>('GET', '/decks')).map((deck) => {
            return deck.name;
        }),
    );
    let created = 0;
    for (const plan of plans) {
        const { colors, entries: planned, file, name } = plan;
        const candidates: string[] = [];
        const notes: string[] = [];
        planned.forEach((entry) => {
            const card = cardFor(entry);
            if (card === undefined) {
                notes.push(entry);
            } else if (!candidates.includes(card)) {
                candidates.push(card);
            }
        });
        const parsed =
            file === undefined
                ? null
                : await call<ParsedDeck>('POST', '/decks/parse', {
                      corrections: {},
                      text: file.text,
                  });
        (parsed?.unmatched ?? []).forEach(({ text }) => {
            notes.push(`Not found while importing: ${text}`);
        });
        const all = [
            ...new Set([...candidates, ...(parsed?.candidates ?? [])]),
        ];
        const summary = `${name}: ${all.length} candidates, ${notes.length} notes, ${
            file === undefined ? 'no deck list' : `deck list from ${file.name}`
        }`;
        if (existing.has(name)) {
            log(`${summary}. Skipped, because you already have this deck.`);
            continue;
        }
        log(summary);
        if (!create) {
            continue;
        }
        const sections =
            parsed === null || parsed.sections.length === 0
                ? [{ cards: [], name: 'Main' }]
                : parsed.sections;
        const { id } = await call<{ id: string }>('POST', '/decks', {
            candidates: all,
            content: {
                colors,
                commander: parsed?.commander ?? [],
                name,
                notes: notes.join('\n'),
                primer: '',
                sections: sections.map((section, index) => {
                    return { ...section, id: `s${index + 1}` };
                }),
            },
        });
        created += 1;

        // read back what was stored, and look for every entry in it
        const stored = await call<Deck>('GET', `/decks/${id}`);
        const lines = stored.content.notes.split('\n');
        const lost = planned.filter((entry) => {
            const card = cardFor(entry);
            return card === undefined
                ? !entry.split('\n').every((line) => {
                      return lines.includes(line);
                  })
                : !stored.candidates.includes(card);
        });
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
            ? `Created ${created} decks, and found every entry in them.`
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
