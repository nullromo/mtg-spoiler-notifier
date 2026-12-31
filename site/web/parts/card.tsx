import { useEffect, useState } from 'react';
import type { Card, Picture } from '../../shared/types.ts';
import { know } from './knownCards.ts';

// The pictures that Scryfall has of a card: only its art, and the whole card in
// several sizes. The largest is for one card, and the grid is for many
type Size = 'art' | 'display' | 'grid' | 'thumb';

export const imageURL = (grid: string, size: Size) => {
    return grid.replace('/grid/', `/${size}/`);
};

// One side of a card. A side without a picture is written out instead
export const CardFace = ({
    card,
    image,
    size,
}: {
    card: Card;
    image: string | null;
    size: Size;
}) => {
    return image === null ? (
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
    );
};

// The art of a card, tiny, beside its name. Its space is kept when there is no
// picture, so that the names in a list line up
export const Miniature = ({ card }: { card: Card | undefined }) => {
    const image = card?.front ?? null;
    return image === null ? (
        <span className='miniature' />
    ) : (
        <img
            alt=''
            className='miniature'
            draggable={false}
            loading='lazy'
            src={imageURL(image, 'art')}
        />
    );
};

// A whole card, small. Its space is kept when there is no picture
export const Thumb = ({ picture }: { picture: Picture | undefined }) => {
    const image = picture?.image ?? null;
    return (
        <span className='thumb' data-card={picture?.name}>
            {image !== null && (
                <img
                    alt={picture?.name}
                    loading='lazy'
                    src={imageURL(image, 'thumb')}
                />
            )}
        </span>
    );
};

// The art of the cards that stand for a deck, side by side. All of them are the
// same size. The space of one is kept when there are none
export const DeckArt = ({ pictures }: { pictures: Picture[] }) => {
    return (
        <span className='deck-art'>
            {pictures.map(({ image, name }) => {
                return (
                    <span data-card={name} key={name}>
                        {image !== null && (
                            <img
                                alt={name}
                                loading='lazy'
                                src={imageURL(image, 'art')}
                            />
                        )}
                    </span>
                );
            })}
        </span>
    );
};

// One card, as large as the space it is given. Pointing at it shows it larger,
// and a printing that is not the one usually shown for its card needs an id for
// that
export const CardImage = ({
    card,
    id = card.name,
    onOpen,
    size,
}: {
    card: Card;
    id?: string;
    onOpen?: () => void;
    size: Size;
}) => {
    const [showBack, setShowBack] = useState(false);
    useEffect(() => {
        know({ [id]: card });
    }, [card, id]);
    const face = (
        <CardFace
            card={card}
            image={showBack ? card.back : card.front}
            size={size}
        />
    );
    return (
        <span className='card-image' data-card={id}>
            {onOpen === undefined ? (
                face
            ) : (
                <button className='open' onClick={onOpen} type='button'>
                    {face}
                </button>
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
