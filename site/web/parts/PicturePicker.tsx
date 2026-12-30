import type { Card } from '../../shared/types.ts';
import { CardSearch } from './CardSearch.tsx';
import { Thumb } from './card.tsx';

const NOTHING = new Set<string>();

// Picks the card whose picture stands for a deck in lists. It does not have to
// be in the deck. Until one is picked, the commander's picture is used
export const PicturePicker = ({
    commander,
    onChange,
    picked,
}: {
    commander: Card | null;
    onChange: (card: Card | null) => void;
    picked: Card | null;
}) => {
    const shown = picked ?? commander;
    return (
        <div className='field'>
            <span>Preview image</span>
            <div className='picture-now'>
                <Thumb
                    picture={
                        shown === null
                            ? null
                            : { image: shown.front, name: shown.name }
                    }
                    size='art'
                />
                <div>
                    {shown !== null && <p>{shown.name}</p>}
                    {picked === null ? (
                        <p className='muted small'>
                            {commander === null
                                ? 'The commander, if there is one'
                                : 'The commander'}
                        </p>
                    ) : (
                        <button
                            className='quiet'
                            onClick={() => {
                                onChange(null);
                            }}
                            type='button'
                        >
                            {commander === null
                                ? 'Remove'
                                : 'Use the commander'}
                        </button>
                    )}
                </div>
            </div>
            <CardSearch
                format={null}
                label='Pick a card'
                most={5}
                onPick={onChange}
                present={NOTHING}
            />
        </div>
    );
};
