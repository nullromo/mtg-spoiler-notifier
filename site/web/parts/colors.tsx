import type { Color } from '../../shared/types.ts';
import { COLORS } from '../../shared/types.ts';

const COLOR_NAMES: Record<string, string> = {
    B: 'black',
    C: 'colorless',
    G: 'green',
    R: 'red',
    U: 'blue',
    W: 'white',
};

const Pip = ({ symbol }: { symbol: string }) => {
    const known = symbol in COLOR_NAMES ? symbol : 'C';
    return <span className={`pip pip-${known}`}>{symbol}</span>;
};

// A deck or a card without any colors is colorless
export const Identity = ({ colors }: { colors: Color[] }) => {
    const shown = colors.length === 0 ? ['C'] : colors;
    const words = shown.map((color) => {
        return COLOR_NAMES[color];
    });
    return (
        <span
            aria-label={`Color identity: ${words.join(', ')}`}
            className='pips'
            role='img'
        >
            {shown.map((color) => {
                return <Pip key={color} symbol={color} />;
            })}
        </span>
    );
};

export const Cost = ({ cost }: { cost: string }) => {
    if (cost === '') {
        return null;
    }
    const symbols = cost.split(/[{}\s]+/).filter((symbol) => {
        return symbol !== '';
    });
    return (
        <span
            aria-label={`Mana cost ${symbols.join(' ')}`}
            className='pips cost'
            role='img'
        >
            {symbols.map((symbol, index) => {
                return symbol === '//' ? (
                    <span key={index}>/</span>
                ) : (
                    <Pip key={index} symbol={symbol} />
                );
            })}
        </span>
    );
};

export const ColorPicker = ({
    colors,
    label,
    onChange,
}: {
    colors: Color[];
    label: string;
    onChange: (colors: Color[]) => void;
}) => {
    return (
        <div aria-label={label} className='pips' role='group' title={label}>
            {COLORS.map((color) => {
                const on = colors.includes(color);
                return (
                    <button
                        aria-label={COLOR_NAMES[color]}
                        aria-pressed={on}
                        className={`pip pip-${color} pip-choice`}
                        key={color}
                        onClick={() => {
                            onChange(
                                on
                                    ? colors.filter((other) => {
                                          return other !== color;
                                      })
                                    : [...colors, color],
                            );
                        }}
                        type='button'
                    >
                        {color}
                    </button>
                );
            })}
        </div>
    );
};
