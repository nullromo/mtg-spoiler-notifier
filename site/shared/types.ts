import type { Format } from './formats.ts';

// What the server and the browser say to each other. The words are defined in
// .claude/CONTEXT.md

export const COLORS = ['W', 'U', 'B', 'R', 'G'] as const;

export type Color = (typeof COLORS)[number];

export type Card = {
    // the other side of a double-faced card
    back: string | null;
    // the formats that do not allow the card, by Scryfall's names for them
    banned: string[];
    colors: Color[];
    cost: string;
    front: string | null;
    // the name is no longer in Scryfall, so the card was renamed or removed
    gone: boolean;
    manaValue: number;
    name: string;
    set: string;
    text: string;
    typeLine: string;
    url: string;
};

export type InboxCard = Card & { spamReason: string | null };

export type Box = 'inbox' | 'spam';

export type DeckCard = { name: string; quantity: number };

export type Section = {
    cards: DeckCard[];
    id: string;
    // cards in the other sections, such as a maybeboard, are shown with the
    // deck but do not count as part of it
    inDeck: boolean;
    name: string;
};

// Everything that a save replaces. Candidates are not part of it, because they
// can be filed from another device while the deck is being edited
export type DeckContent = {
    // a deck without any colors is colorless
    colors: Color[];
    commander: DeckCard[];
    // null when its owner has not said what the deck is for
    format: Format | null;
    name: string;
    notes: string;
    // the card whose picture stands for the deck in lists, or null for the
    // commander's. It does not have to be in the deck
    picture: string | null;
    primer: string;
    sections: Section[];
};

export type Deck = {
    candidates: string[];
    cards: Record<string, Card>;
    content: DeckContent;
    id: string;
    mine: boolean;
    owner: string;
    version: number;
};

export type Picture = { image: string | null; name: string };

export type DeckSummary = {
    candidates: string[];
    // the commander and the sections that are in the deck
    cards: string[];
    colors: Color[];
    createdAt: string;
    filedAt: string | null;
    id: string;
    name: string;
    // the sections that are not in the deck
    outside: Array<{ cards: string[]; name: string }>;
    picture: Picture | null;
    // when the cards that are in the deck changed
    updatedAt: string;
};

export type Profile = { decks: DeckSummary[]; username: string };

export type VersionSummary = { number: number; savedAt: string; size: number };

export type User = { email: string; inboxStart: string; username: string };

export type Session = {
    counts: Record<Box | 'decks', number>;
    user: User | null;
};

export type Dismissed = {
    // cards that were reviewed on another device in the meantime are left out
    dismissed: string[];
    session: Session;
};

export type Filed = {
    // the decks where the card was not a candidate before
    deckIDs: string[];
    session: Session;
};

// A name that matched no card, and the closest one that exists
export type Unmatched = { suggestion: string | null; text: string };

export type MatchResult = {
    cards: Card[];
    // the name of the card that each text means
    names: Record<string, string>;
    unmatched: Unmatched[];
};

export type ParsedDeck = {
    candidates: string[];
    commander: DeckCard[];
    sections: Array<Omit<Section, 'id'>>;
    unmatched: Unmatched[];
};
