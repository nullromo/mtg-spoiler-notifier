import { useState } from 'react';
import { readQuantity } from './quantity.ts';

// Anything can be typed in the box, and what it says counts once it is left
export const QuantityBox = ({
    label,
    onChange,
    quantity,
}: {
    label: string;
    onChange: (quantity: number) => void;
    quantity: number;
}) => {
    const [typed, setTyped] = useState<string | null>(null);
    return (
        <input
            aria-label={label}
            className='quantity-box'
            inputMode='numeric'
            onBlur={() => {
                if (typed !== null) {
                    onChange(readQuantity(typed, quantity));
                    setTyped(null);
                }
            }}
            onChange={(event) => {
                setTyped(event.target.value);
            }}
            onFocus={(event) => {
                event.target.select();
            }}
            onKeyDown={(event) => {
                if (event.key === 'Enter') {
                    event.currentTarget.blur();
                }
            }}
            type='number'
            value={typed ?? quantity}
        />
    );
};
