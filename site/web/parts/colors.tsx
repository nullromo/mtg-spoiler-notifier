import type { Color } from '../../shared/types.ts';
import { COLORS } from '../../shared/types.ts';
import type { ColorChoice } from './deckListView.ts';
import { chooseColor } from './deckListView.ts';
import { partsOf } from './symbols.ts';

const COLOR_NAMES: Record<string, string> = {
    B: 'black',
    C: 'colorless',
    G: 'green',
    R: 'red',
    U: 'blue',
    W: 'white',
};

const Pip = ({ symbol }: { symbol: string }) => {
    const parts = partsOf(symbol);
    const [first] = parts;
    if (parts.length === 1) {
        return (
            <span className={`pip pip-${first?.color ?? 'C'}`}>{symbol}</span>
        );
    }
    return (
        <span className='pip pip-split'>
            {parts.map(({ color, text }, index) => {
                return (
                    <span className={`pip-${color}`} key={index}>
                        {text}
                    </span>
                );
            })}
        </span>
    );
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

const Choices = <T extends ColorChoice>({
    choices,
    chosen,
    label,
    onChoose,
}: {
    choices: readonly T[];
    chosen: readonly T[];
    label: string;
    onChoose: (choice: T) => void;
}) => {
    return (
        <div aria-label={label} className='pips' role='group' title={label}>
            {choices.map((choice) => {
                return (
                    <button
                        aria-label={COLOR_NAMES[choice]}
                        aria-pressed={chosen.includes(choice)}
                        className={`pip pip-${choice} pip-choice`}
                        key={choice}
                        onClick={() => {
                            onChoose(choice);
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

// For saying which colors a deck has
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
        <Choices
            choices={COLORS}
            chosen={colors}
            label={label}
            onChoose={(color) => {
                onChange(
                    colors.includes(color)
                        ? colors.filter((other) => {
                              return other !== color;
                          })
                        : [...colors, color],
                );
            }}
        />
    );
};

// For finding decks, which can also be the ones without colors
export const ColorFilter = ({
    chosen,
    onChange,
}: {
    chosen: ColorChoice[];
    onChange: (chosen: ColorChoice[]) => void;
}) => {
    return (
        <Choices
            choices={[...COLORS, 'C']}
            chosen={chosen}
            label='Only decks with these colors'
            onChoose={(choice) => {
                onChange(chooseColor(chosen, choice));
            }}
        />
    );
};
