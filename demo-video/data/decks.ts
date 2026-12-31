import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { ScryfallCard } from '../../site/server/cards.ts';
import type { Color } from '../../site/shared/types.ts';

const read = (file: string): unknown => {
    return JSON.parse(
        readFileSync(path.join(import.meta.dirname, file), 'utf8'),
    );
};

export type SampleDeck = {
    artifacts: string[];
    colors: Color[];
    commander: string;
    creatures: string[];
    lands: string[];
    name: string;
    spells: string[];
};

export type IntroCard = {
    image: string;
    name: string;
    // in dollars, on the day that the card was picked
    price: number;
    set: string;
};

export const DECKS = read('decks.json') as SampleDeck[];

// The deck that the video opens. Its color for the cards is blue and black
export const MAIN_DECK = 'Zombie Buffet';

// The card that the video files and then puts in the deck
export const STAR = 'Hela, Mistress of Darkness // Dark Tutor';

// The cards that come into the inbox while the video shows it, one after
// another. After the star, the inbox goes back to the first ones, which the
// video dismisses, so those should not be candidates in the main deck
export const ARRIVALS = [
    'Penance Stare',
    'Shimmering Citadel',
    'Gargantos, the Endbringer',
    'Magik, Illyana Rasputin // Darkchild, Demon Uncaged',
    'Goramou the Coral-Taken',
    'Ring of Unity',
    STAR,
];

// How many of them the video dismisses
export const DISMISSED = 3;

// Every new card that the video shows. These have to be cards that were
// previewed lately, so that the set they are from is not out yet
export const PREVIEWS = [
    STAR,
    'Penance Stare',
    'Shimmering Citadel',
    'Abyssal Lotus',
    'Salinae, the Ocean Mother',
    'Magik, Illyana Rasputin // Darkchild, Demon Uncaged',
    'Tecton, Malignant Ruin',
    'The Darkhold',
    'Ring of Unity',
    'Goramou the Coral-Taken',
    'Rise from the Nether',
    'Calmwater Mentor',
    'Gargantos, the Endbringer',
    "Hela's Arcanum",
    'Temple of Khonshu',
];

export const CANDIDATES: Record<string, string[]> = {
    'Choir Practice': ['Calmwater Mentor', 'Penance Stare'],
    "Devil's Bargain": [
        'Magik, Illyana Rasputin // Darkchild, Demon Uncaged',
        'The Darkhold',
    ],
    'Dragon Problems': ['Goramou the Coral-Taken'],
    'Goblins, Obviously': ['Rise from the Nether'],
    'Something in the Water': ['Salinae, the Ocean Mother'],
    [MAIN_DECK]: ['The Darkhold', 'Tecton, Malignant Ruin', 'Abyssal Lotus'],
};

export const MAYBEBOARD = ['Rooftop Storm', 'Ghoulcaller Gisa'];

export const NOTES = `Needs one more board wipe
Cut a tapped land for Watery Grave?
Try Hela at the next game night
Ask Sam about trading for The One Ring`;

export const PRIMER = `# How this pile works

Fill the graveyard, bring everything back, and let [[The Scarab God]] turn the leftovers into 4/4s.

## The plan

1. **Early:** [[Stitcher's Supplier]] and [[Carrion Feeder]] get the bin going.
2. **Middle:** lords like [[Death Baron]] and [[Diregraf Captain]] make the tokens hit hard.
3. **Late:** [[Gray Merchant of Asphodel]], over and over, until nobody is left.

## Cards to watch

- [[Hela, Mistress of Darkness]] makes a crowd of Zombies every time somebody loses life.
- [[Rhystic Study]] keeps the hand full while the board rots.
`;

export const BASICS: Record<Color, string> = {
    B: 'Swamp',
    G: 'Forest',
    R: 'Mountain',
    U: 'Island',
    W: 'Plains',
};

// every card that the site has to know about
export const neededNames = () => {
    const linked = [...PRIMER.matchAll(/\[\[(.+?)\]\]/g)].map((match) => {
        return match[1] ?? '';
    });
    return new Set([
        ...DECKS.flatMap((deck) => {
            return [
                deck.commander,
                ...deck.creatures,
                ...deck.spells,
                ...deck.artifacts,
                ...deck.lands,
            ];
        }),
        ...PREVIEWS,
        ...MAYBEBOARD,
        ...Object.values(BASICS),
        ...linked,
    ]);
};

export const readCards = () => {
    return read('cards.json') as ScryfallCard[];
};

export const readIntro = () => {
    return read('intro.json') as IntroCard[];
};
