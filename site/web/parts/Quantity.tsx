import type { DeckCard } from '../../shared/types.ts';

// How many there are of a card, unless there is only one. The names in a section
// that has a number stay lined up, and other sections have no space for one
export const Quantity = ({
    quantity,
    section,
}: {
    quantity: number;
    section: DeckCard[];
}) => {
    const numbered = section.some((card) => {
        return card.quantity > 1;
    });
    return numbered ? (
        <span className='quantity'>{quantity > 1 && quantity}</span>
    ) : null;
};
