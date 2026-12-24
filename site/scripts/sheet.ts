import { normalizeName } from '../shared/cardNames.ts';
import type { Color } from '../shared/types.ts';
import { COLORS } from '../shared/types.ts';

// Reads a spreadsheet that has one column for each deck: the name of the deck,
// its color identity as colored squares, possibly a number, and then one entry
// to a cell

export type SheetDeck = {
    colors: Color[] | null;
    entries: string[];
    name: string;
};

export const parseCSV = (source: string) => {
    const rows: string[][] = [];
    const text = source.replaceAll('\r\n', '\n');
    let row: string[] = [];
    let cell = '';
    let quoted = false;
    const endCell = () => {
        row.push(cell);
        cell = '';
    };
    for (let index = 0; index < text.length; index += 1) {
        const letter = text.charAt(index);
        if (quoted) {
            if (letter !== '"') {
                cell += letter;
            } else if (text.charAt(index + 1) === '"') {
                cell += '"';
                index += 1;
            } else {
                quoted = false;
            }
        } else if (letter === '"') {
            quoted = true;
        } else if (letter === ',') {
            endCell();
        } else if (letter === '\n') {
            endCell();
            rows.push(row);
            row = [];
        } else {
            cell += letter;
        }
    }
    if (cell !== '' || row.length > 0) {
        endCell();
        rows.push(row);
    }
    return rows;
};

const SQUARES: Array<[string, Color]> = [
    ['\u2b1c', 'W'],
    ['\ud83d\udfe6', 'U'],
    ['\u2b1b', 'B'],
    ['\ud83d\udfe5', 'R'],
    ['\ud83d\udfe9', 'G'],
];

// the colors that a cell of squares stands for, or null for any other cell
export const readSquares = (cell: string): Color[] | null => {
    let rest = cell.replace(/[\s\ufe0e\ufe0f]/g, '');
    if (rest === '') {
        return null;
    }
    const found = new Set<Color>();
    SQUARES.forEach(([square, color]) => {
        if (rest.includes(square)) {
            found.add(color);
            rest = rest.replaceAll(square, '');
        }
    });
    return rest === ''
        ? COLORS.filter((color) => {
              return found.has(color);
          })
        : null;
};

export const readSheet = (rows: string[][]): SheetDeck[] => {
    const at = (row: number, column: number) => {
        return (rows[row]?.[column] ?? '').trim();
    };
    // a legend or a column of checkboxes can stand next to the decks
    const isDeckName = (text: string) => {
        return (
            text !== '' &&
            readSquares(text) === null &&
            !/^(true|false)$/i.test(text)
        );
    };
    // the row of color identities is the one with the most of them under the
    // name of a deck
    const identities = rows.map((row, index) => {
        return row.filter((cell, column) => {
            return (
                readSquares(cell) !== null && isDeckName(at(index - 1, column))
            );
        }).length;
    });
    const most = Math.max(0, ...identities);
    const colorRow = identities.indexOf(most);
    if (most === 0) {
        throw new Error('The sheet has no row of color identities.');
    }
    const width = Math.max(
        ...rows.map((row) => {
            return row.length;
        }),
    );
    const numbers = (rows[colorRow + 1] ?? []).slice(2).filter((cell) => {
        return cell.trim() !== '';
    });
    const hasRatings =
        numbers.length > 0 &&
        numbers.every((cell) => {
            return /^\s*\d+(\.\d+)?\s*$/.test(cell);
        });
    const firstEntry = colorRow + (hasRatings ? 2 : 1);

    const decks: SheetDeck[] = [];
    const strays: string[] = [];
    for (let column = 0; column < width; column += 1) {
        const name = at(colorRow - 1, column);
        const entries = [
            ...new Set(
                rows
                    .map((_, row) => {
                        return row < firstEntry ? '' : at(row, column);
                    })
                    .filter((entry) => {
                        return entry !== '';
                    }),
            ),
        ];
        if (isDeckName(name)) {
            decks.push({
                colors:
                    readSquares(at(colorRow, column)) ??
                    (normalizeName(name) === 'colorless' ? [] : null),
                entries,
                name,
            });
        } else if (name === '') {
            strays.push(...entries);
        }
    }
    if (strays.length > 0) {
        throw new Error(
            `These entries are in a column that has no deck name:\n${strays.join('\n')}`,
        );
    }
    return decks;
};
