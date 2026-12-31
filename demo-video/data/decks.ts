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

// A card that is only shown for its looks
export type ShownCard = {
    image: string;
    name: string;
    // in dollars, on the day that the card was picked
    price: number;
    set: string;
};

// The cards that updateCards.ts picks. The intro, the outro, and the new cards
// do not have any card in common
export type Picks = {
    // the cards that come into the inbox, one after another. The last one is
    // the star, which the video files and then puts in the deck. After it, the
    // inbox goes back to the first ones, which the video dismisses
    arrivals: string[];
    // new cards that wait beside a deck, by the name of the deck
    candidates: Record<string, string[]>;
    // the decks that the star is filed under
    filedUnder: string[];
    intro: ShownCard[];
    outro: ShownCard[];
};

export const DECKS = read('decks.json') as SampleDeck[];

// The deck that the video opens. Its color for the cards is blue and black
export const MAIN_DECK = 'Zombie Buffet';

// The decks that the star can be filed under, with the ones to use first
export const HOMES = [
    MAIN_DECK,
    "Devil's Bargain",
    'Graveyard Shift',
    'Something in the Water',
    'Bolt the Bird',
];

// How many of the cards that come into the inbox the video dismisses
export const DISMISSED = 3;

export const PICKS = read('picks.json') as Picks;

export const STAR = PICKS.arrivals.at(-1) ?? '';

// Its art is blue. It is only shown blurred, as a background
export const BACKDROP = 'Salinae, the Ocean Mother';

const frontOf = (name: string) => {
    return name.split(' // ')[0] ?? name;
};

export const MAYBEBOARD = ['Rooftop Storm', 'Ghoulcaller Gisa'];

export const NOTES = `Needs one more board wipe
Cut a tapped land for Watery Grave?
Try ${frontOf(STAR).split(',')[0]} at the next game night
Ask Sam about trading for The One Ring`;

export const primerOf = (star: string) => {
    return `# How this pile works

Fill the graveyard, bring everything back, and let [[The Scarab God]] turn the leftovers into 4/4s.

## The plan

1. **Early:** [[Stitcher's Supplier]] and [[Carrion Feeder]] get the bin going.
2. **Middle:** lords like [[Death Baron]] and [[Diregraf Captain]] make the tokens hit hard.
3. **Late:** [[Gray Merchant of Asphodel]], over and over, until nobody is left.

## Cards to watch

- [[${frontOf(star)}]] was just spoiled, and already has a spot.
- [[Rhystic Study]] keeps the hand full while the board rots.
`;
};

export const BASICS: Record<Color, string> = {
    B: 'Swamp',
    G: 'Forest',
    R: 'Mountain',
    U: 'Island',
    W: 'Plains',
};

// every card that the site has to know about
export const neededNames = ({ arrivals, candidates }: Picks) => {
    const primer = primerOf(arrivals.at(-1) ?? '');
    const linked = [...primer.matchAll(/\[\[(.+?)\]\]/g)].map((match) => {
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
        ...arrivals,
        ...Object.values(candidates).flat(),
        BACKDROP,
        ...MAYBEBOARD,
        ...Object.values(BASICS),
        ...linked,
    ]);
};

export const readCards = () => {
    return read('cards.json') as ScryfallCard[];
};
