import { useCallback, useEffect, useRef } from 'react';
import type { InboxCard } from '../../shared/types.ts';
import { imageURL } from './card.tsx';

// Every card in the inbox as a tiny picture, in a row that scrolls sideways. It
// takes the place of the list where there is no space beside the card
export const InboxStrip = ({
    cards,
    current,
    onChoose,
}: {
    cards: InboxCard[];
    current: string | null;
    onChoose: (card: InboxCard) => void;
}) => {
    const strip = useRef<HTMLUListElement>(null);
    const shown = useRef<HTMLButtonElement>(null);

    // an end is faded while there are more cards past it
    const fade = useCallback(() => {
        const element = strip.current;
        if (element !== null) {
            const { clientWidth, scrollLeft, scrollWidth } = element;
            element.toggleAttribute('data-before', scrollLeft > 2);
            element.toggleAttribute(
                'data-after',
                scrollLeft + clientWidth < scrollWidth - 2,
            );
        }
    }, []);
    useEffect(() => {
        const row = strip.current;
        const button = shown.current;
        if (row !== null && button !== null) {
            row.scrollTo({
                left:
                    button.offsetLeft -
                    (row.clientWidth - button.offsetWidth) / 2,
            });
        }
        fade();
    }, [cards, current, fade]);
    useEffect(() => {
        const observer = new ResizeObserver(fade);
        if (strip.current !== null) {
            observer.observe(strip.current);
        }
        return () => {
            observer.disconnect();
        };
    }, [fade]);

    return (
        <ul
            aria-label='Cards in the inbox'
            className='inbox-strip'
            onScroll={fade}
            ref={strip}
        >
            {cards.map((card) => {
                const isCurrent = card.name === current;
                return (
                    <li key={card.name}>
                        <button
                            aria-current={isCurrent}
                            aria-label={card.name}
                            onClick={() => {
                                onChoose(card);
                            }}
                            ref={isCurrent ? shown : null}
                            type='button'
                        >
                            {card.front === null ? (
                                card.name
                            ) : (
                                <img
                                    alt=''
                                    draggable={false}
                                    loading='lazy'
                                    src={imageURL(card.front, 'thumb')}
                                />
                            )}
                        </button>
                    </li>
                );
            })}
        </ul>
    );
};
