import { useState } from 'react';
import type { Card } from '../../shared/types.ts';

// Scryfall's sizes: 100, 488, and 672 pixels wide
type Size = 'display' | 'grid' | 'thumb';

export const imageURL = (grid: string, size: Size) => {
    return grid.replace('/grid/', `/${size}/`);
};

// One card, as large as the space it is given. A card without a picture is
// written out instead
export const CardImage = ({ card, size }: { card: Card; size: Size }) => {
    const [showBack, setShowBack] = useState(false);
    const image = showBack ? card.back : card.front;
    return (
        <span className='card-image'>
            {image === null ? (
                <span className='card-text'>
                    <strong>{card.name}</strong>
                    <span>{card.cost}</span>
                    <span>{card.typeLine}</span>
                    <span>{card.text}</span>
                </span>
            ) : (
                <img
                    alt={card.name}
                    draggable={false}
                    loading={size === 'grid' ? 'lazy' : 'eager'}
                    src={imageURL(image, size)}
                />
            )}
            {card.back !== null && (
                <button
                    className='flip'
                    onClick={(event) => {
                        // the card can sit inside something that is clickable
                        event.preventDefault();
                        event.stopPropagation();
                        setShowBack(!showBack);
                    }}
                    type='button'
                >
                    Turn over
                </button>
            )}
        </span>
    );
};
