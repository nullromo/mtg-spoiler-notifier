import type { Card, DeckCard, DeckContent } from '../../shared/types.ts';
import { sorted } from './deckOrder.ts';
import { NotesText } from './Notes.tsx';
import { Quantity } from './Quantity.tsx';

type Group = { cards: DeckCard[]; id: string; name: string };

// The whole deck as plain names, for reading at a glance
export const DeckOutline = ({
    candidates,
    cards,
    content,
}: {
    candidates: string[];
    cards: Record<string, Card>;
    content: DeckContent;
}) => {
    const { commander, notes, sections } = sorted(content, cards);
    const side = (inDeck: boolean) => {
        return sections.filter((section) => {
            return section.inDeck === inDeck && section.cards.length > 0;
        });
    };
    const outside = side(false);
    const part = (group: Group) => {
        return (
            <section className='outline-part' key={group.id}>
                <h2>{group.name}</h2>
                <ul>
                    {group.cards.map((card) => {
                        return (
                            <li key={card.name}>
                                <Quantity
                                    quantity={card.quantity}
                                    section={group.cards}
                                />
                                {card.name}
                            </li>
                        );
                    })}
                </ul>
            </section>
        );
    };
    return (
        <>
            {notes.trim() !== '' && (
                <section className='outline-part'>
                    <h2>Notes</h2>
                    <NotesText text={notes} />
                </section>
            )}
            {candidates.length > 0 && (
                <section className='outline-part candidates'>
                    <h2>Candidates</h2>
                    <ul>
                        {candidates.map((name) => {
                            return <li key={name}>{name}</li>;
                        })}
                    </ul>
                </section>
            )}
            {commander.length > 0 &&
                part({
                    cards: commander,
                    id: 'commander',
                    name: 'Commander',
                })}
            {side(true).map(part)}
            {outside.length > 0 && (
                <div className='outline-outside'>
                    <p>Not in the deck</p>
                    {outside.map(part)}
                </div>
            )}
        </>
    );
};
