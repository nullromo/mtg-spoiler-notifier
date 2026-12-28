import { useEffect, useRef } from 'react';
import type { InboxCard } from '../../shared/types.ts';
import { Cost } from './colors.tsx';

// Every card in the inbox by name, for jumping to one of them
export const InboxList = ({
    cards,
    current,
    onChoose,
}: {
    cards: InboxCard[];
    current: string | null;
    onChoose: (card: InboxCard) => void;
}) => {
    const shown = useRef<HTMLButtonElement>(null);
    useEffect(() => {
        shown.current?.scrollIntoView({ block: 'nearest' });
    }, [current]);
    const list = (listed: InboxCard[]) => {
        return (
            <ul>
                {listed.map((card) => {
                    const isCurrent = card.name === current;
                    return (
                        <li key={card.name}>
                            <button
                                aria-current={isCurrent}
                                onClick={() => {
                                    onChoose(card);
                                }}
                                ref={isCurrent ? shown : null}
                                type='button'
                            >
                                <span>{card.name}</span>
                                <Cost cost={card.cost} />
                            </button>
                        </li>
                    );
                })}
            </ul>
        );
    };
    const skipped = cards.filter((card) => {
        return card.skipped;
    });
    return (
        <aside aria-label='Cards in the inbox' className='inbox-list'>
            {list(
                cards.filter((card) => {
                    return !card.skipped;
                }),
            )}
            {skipped.length > 0 && (
                <>
                    <h2>
                        Skipped <span>{skipped.length}</span>
                    </h2>
                    {list(skipped)}
                </>
            )}
        </aside>
    );
};
