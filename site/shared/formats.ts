// Ways of playing that a deck can be for. The keys are Scryfall's, which says
// for each of them which cards are banned
export const FORMATS = {
    commander: 'Commander',
    standard: 'Standard',
    pioneer: 'Pioneer',
    modern: 'Modern',
    legacy: 'Legacy',
    vintage: 'Vintage',
    pauper: 'Pauper',
};

export type Format = keyof typeof FORMATS;

export const FORMAT_IDS = Object.keys(FORMATS) as Format[];

export const findFormat = (id: string | null): Format | null => {
    return (
        FORMAT_IDS.find((format) => {
            return format === id;
        }) ?? null
    );
};
