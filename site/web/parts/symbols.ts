import type { Color } from '../../shared/types.ts';
import { COLORS } from '../../shared/types.ts';

export type SymbolPart = { color: Color | 'C'; text: string };

const isColor = (text: string): text is Color => {
    return (COLORS as readonly string[]).includes(text);
};

// The ways of paying for one mana symbol. {W/U} takes white or blue, {2/W} takes
// two of anything or white, and the P in {W/P} is for paying life instead of the
// color before it, so it has that color
export const partsOf = (symbol: string): SymbolPart[] => {
    return symbol.split('/').map((text, index, parts) => {
        const color = text === 'P' ? (parts[index - 1] ?? '') : text;
        return { color: isColor(color) ? color : 'C', text };
    });
};
