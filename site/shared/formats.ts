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
    brawl: 'Brawl',
    standardbrawl: 'Standard Brawl',
    paupercommander: 'Pauper Commander',
    duel: 'Duel Commander',
    predh: 'PreDH',
    oathbreaker: 'Oathbreaker',
    alchemy: 'Alchemy',
    historic: 'Historic',
    timeless: 'Timeless',
    gladiator: 'Gladiator',
    premodern: 'Premodern',
    oldschool: 'Old School',
    penny: 'Penny Dreadful',
};

export type Format = keyof typeof FORMATS;

export const FORMAT_IDS = Object.keys(FORMATS) as Format[];

// where a deck normally has one of each card
export const SINGLETON = new Set<Format>([
    'brawl',
    'commander',
    'duel',
    'gladiator',
    'oathbreaker',
    'paupercommander',
    'predh',
    'standardbrawl',
]);
