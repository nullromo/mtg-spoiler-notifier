// The form of a card name used for comparing. Accents, case, and punctuation
// are ignored, so "Lim-Dul's Vault" and "fire/ice" find the right cards
export const normalizeName = (name: string) => {
    const normalized = name
        .normalize('NFD')
        .replace(/\p{Diacritic}/gu, '')
        .toLowerCase()
        .replace(/['\u2019]/g, '')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
    // a few names have no letters or digits at all
    return normalized === '' ? name.trim().toLowerCase() : normalized;
};

// how many letters have to be added, removed, or changed to turn one text into
// the other
export const editDistance = (a: string, b: string) => {
    let previous = Array.from({ length: b.length + 1 }, (_, index) => {
        return index;
    });
    for (let row = 1; row <= a.length; row += 1) {
        const current = [row];
        for (let column = 1; column <= b.length; column += 1) {
            const same = a[row - 1] === b[column - 1];
            current.push(
                Math.min(
                    (previous[column] ?? 0) + 1,
                    (current[column - 1] ?? 0) + 1,
                    (previous[column - 1] ?? 0) + (same ? 0 : 1),
                ),
            );
        }
        previous = current;
    }
    return previous[b.length] ?? 0;
};
