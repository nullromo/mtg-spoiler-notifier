import { MOST_PICTURES } from '../../shared/decks.ts';
import type { Card } from '../../shared/types.ts';
import { CardSearch } from './CardSearch.tsx';
import { Miniature } from './card.tsx';
import { CloseIcon } from './icons.tsx';

// Picks the cards whose pictures stand for a deck in lists. They do not have to
// be in the deck. Until some are picked, they are the commanders, and picking
// one adds it to those
export const PicturePicker = ({
    commanders,
    onChange,
    picked,
}: {
    commanders: Card[];
    onChange: (cards: Card[]) => void;
    picked: Card[];
}) => {
    const automatic = picked.length === 0;
    const shown = automatic ? commanders.slice(0, MOST_PICTURES) : picked;
    return (
        <div className='field'>
            <span>Preview images</span>
            {shown.length > 0 && (
                <ul className='picked-pictures'>
                    {shown.map((card) => {
                        return (
                            <li data-card={card.name} key={card.name}>
                                <Miniature card={card} />
                                <span>{card.name}</span>
                                {/* without any, it would be back at once */}
                                {(!automatic || shown.length > 1) && (
                                    <button
                                        aria-label={`Remove ${card.name}`}
                                        className='icon-button'
                                        onClick={() => {
                                            onChange(
                                                shown.filter((other) => {
                                                    return other !== card;
                                                }),
                                            );
                                        }}
                                        type='button'
                                    >
                                        <CloseIcon />
                                    </button>
                                )}
                            </li>
                        );
                    })}
                </ul>
            )}
            {automatic && (
                <p className='muted small'>
                    {shown.length === 0
                        ? 'The commander, if there is one'
                        : shown.length === 1
                          ? 'The commander'
                          : 'The commanders'}
                </p>
            )}
            {shown.length < MOST_PICTURES && (
                <CardSearch
                    format={null}
                    label='Pick a card'
                    most={5}
                    onPick={(card) => {
                        if (
                            !shown.some((other) => {
                                return other.name === card.name;
                            })
                        ) {
                            onChange([...shown, card]);
                        }
                    }}
                    present={
                        new Set(
                            shown.map((card) => {
                                return card.name;
                            }),
                        )
                    }
                />
            )}
        </div>
    );
};
