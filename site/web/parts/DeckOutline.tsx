import type { DeckCard, DeckContent } from '../../shared/types.ts';

type Group = { cards: DeckCard[]; id: string; name: string };

// The whole deck as plain names, for reading at a glance
export const DeckOutline = ({
    candidates,
    content,
}: {
    candidates: string[];
    content: DeckContent;
}) => {
    const side = (inDeck: boolean) => {
        return content.sections.filter((section) => {
            return section.inDeck === inDeck && section.cards.length > 0;
        });
    };
    const outside = side(false);
    const part = (group: Group) => {
        return (
            <section className='outline-part' key={group.id}>
                <h2>{group.name}</h2>
                <ul>
                    {[...group.cards]
                        .sort((a, b) => {
                            return a.name.localeCompare(b.name);
                        })
                        .map((card) => {
                            return (
                                <li key={card.name}>
                                    <span className='quantity'>
                                        {card.quantity}
                                    </span>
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
            {content.notes.trim() !== '' && (
                <section className='outline-part'>
                    <h2>Notes</h2>
                    <p className='notes-text'>{content.notes}</p>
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
            {content.commander.length > 0 &&
                part({
                    cards: content.commander,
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
