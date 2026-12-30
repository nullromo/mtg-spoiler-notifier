import { readingOrder } from '../../shared/decks.ts';
import type { Card, DeckCard, DeckContent } from '../../shared/types.ts';

// Puts the cards of every section in the order that decks are read in
export const sorted = (
    content: DeckContent,
    cards: Record<string, Card>,
): DeckContent => {
    const order = readingOrder(cards);
    const inOrder = (group: DeckCard[]) => {
        return [...group].sort((a, b) => {
            return order(a.name, b.name);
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
