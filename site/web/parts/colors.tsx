import type { Color } from '../../shared/types.ts';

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

export const Identity = ({ colors }: { colors: Color[] | null }) => {
    if (colors === null) {
        return <span className='muted small'>No color identity</span>;
    }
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

const CHOICES = ['W', 'U', 'B', 'R', 'G', 'C'];

export const IdentityPicker = ({
    colors,
    onChange,
}: {
    colors: Color[] | null;
    onChange: (colors: Color[] | null) => void;
}) => {
    return (
        <div aria-label='Color identity' className='pips' role='group'>
            {CHOICES.map((choice) => {
                const on =
                    colors !== null &&
                    (choice === 'C'
                        ? colors.length === 0
                        : colors.includes(choice as Color));
                return (
                    <button
                        aria-label={COLOR_NAMES[choice]}
                        aria-pressed={on}
                        className={`pip pip-${choice} pip-choice`}
                        key={choice}
                        onClick={() => {
                            if (choice === 'C') {
                                onChange(on ? null : []);
                                return;
                            }
                            const others = (colors ?? []).filter((color) => {
                                return color !== choice;
                            });
                            const next = on
                                ? others
                                : [...others, choice as Color];
                            onChange(next.length === 0 ? null : next);
                        }}
                        type='button'
                    >
                        {choice}
                    </button>
                );
            })}
        </div>
    );
};
