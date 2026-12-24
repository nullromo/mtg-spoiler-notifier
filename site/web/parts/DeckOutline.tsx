import type { DeckContent } from '../../shared/types.ts';

// The whole deck as plain names, for reading at a glance
export const DeckOutline = ({
    candidates,
    content,
}: {
    candidates: string[];
    content: DeckContent;
}) => {
    const groups = [
        { cards: content.commander, id: 'commander', name: 'Commander' },
        ...content.sections,
    ].filter((group) => {
        return group.cards.length > 0;
    });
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
            {groups.map((group) => {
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
            })}
        </>
    );
};
