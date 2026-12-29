import { FORMATS } from '../../shared/formats.ts';
import type { Format } from '../../shared/formats.ts';
import type { Card, DeckCard, DeckContent } from '../../shared/types.ts';

// Things about a card in a deck that its owner may have missed. They are only
// pointed out, and nothing depends on them
export type Warning = {
    detail: string;
    kind: 'banned' | 'repeated';
    text: string;
};

export const bannedIn = (
    format: Format | null,
    card: Card | undefined,
): Warning[] => {
    return format !== null && card?.banned.includes(format) === true
        ? [
              {
                  detail: `Banned in ${FORMATS[format]}`,
                  kind: 'banned',
                  text: 'Banned',
              },
          ]
        : [];
};

// basic lands, and cards such as Relentless Rats
const canRepeat = (card: Card | undefined) => {
    return (
        card !== undefined &&
        (/\bBasic\b/.test(card.typeLine) ||
            /a deck can have (any number of|up to \S+) cards named/i.test(
                card.text,
            ))
    );
};

const COMMANDER = { id: 'commander', name: 'Commander' };

// Looks through a deck once, and gives back a function for each of its cards.
// That takes the ID of the section that the card is shown in
export const findWarnings = (
    content: DeckContent,
    cards: Record<string, Card>,
) => {
    const { format } = content;
    const inDeck = [
        { ...COMMANDER, cards: content.commander },
        ...content.sections.filter((section) => {
            return section.inDeck;
        }),
    ];
    const places = new Map<string, Array<{ id: string; name: string }>>();
    inDeck.forEach((group) => {
        group.cards.forEach(({ name }) => {
            places.set(name, [...(places.get(name) ?? []), group]);
        });
    });
    const names = (groups: Array<{ name: string }>) => {
        return groups
            .map((group) => {
                return group.name;
            })
            .join(', ');
    };

    const forCandidate = ({ name }: DeckCard): Warning[] => {
        const found = places.get(name) ?? [];
        return [
            ...bannedIn(format, cards[name]),
            ...(found.length > 0
                ? [
                      {
                          detail: `Already in ${names(found)}`,
                          kind: 'repeated' as const,
                          text: 'In deck',
                      },
                  ]
                : []),
        ];
    };

    const forCard = (group: string, { name, quantity }: DeckCard) => {
        const found = places.get(name) ?? [];
        const others = found.filter(({ id }) => {
            return id !== group;
        });
        const warnings = bannedIn(format, cards[name]);
        // the same card in a sideboard or a maybeboard is nothing unusual
        if (others.length === found.length || canRepeat(cards[name])) {
            return warnings;
        }
        // where a deck has one of each card
        const tooMany = quantity > 1 && format === 'commander';
        if (others.length > 0 || tooMany) {
            warnings.push({
                detail:
                    others.length > 0
                        ? `Also in ${names(others)}`
                        : `${quantity} copies`,
                kind: 'repeated',
                text: 'Duplicate',
            });
        }
        return warnings;
    };

    return { forCandidate, forCard };
};
