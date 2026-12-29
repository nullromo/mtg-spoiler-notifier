import type { Card, DeckCard, DeckContent } from '../../shared/types.ts';

// Puts the cards of every section in the order that decks are read in: the
// cheapest first, and by name among cards that cost the same. Cards that nothing
// is known about go last
export const sorted = (
    content: DeckContent,
    cards: Record<string, Card>,
): DeckContent => {
    const manaValue = ({ name }: DeckCard) => {
        return cards[name]?.manaValue ?? Number.MAX_SAFE_INTEGER;
    };
    const inOrder = (group: DeckCard[]) => {
        return [...group].sort((a, b) => {
            return manaValue(a) - manaValue(b) || a.name.localeCompare(b.name);
        });
    };
    return {
        ...content,
        commander: inOrder(content.commander),
        sections: content.sections.map((section) => {
            return { ...section, cards: inOrder(section.cards) };
        }),
    };
};
