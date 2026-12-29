import { useEffect, useState } from 'react';
import { fits, whereIn } from '../../shared/decks.ts';
import type { Card, Deck, DeckSummary } from '../../shared/types.ts';
import { useLoad } from '../hooks.ts';
import { imageURL } from './card.tsx';
import { Identity } from './colors.tsx';
import { DeckOutline } from './DeckOutline.tsx';
import { ErrorText } from './feedback.tsx';

// the decks that were filed to most recently come first
const byRecentUse = (a: DeckSummary, b: DeckSummary) => {
    return (
        (b.filedAt ?? '').localeCompare(a.filedAt ?? '') ||
        a.name.localeCompare(b.name)
    );
};

const DeckGlance = ({
    checked,
    deck,
    onBack,
    onToggle,
}: {
    checked: boolean;
    deck: DeckSummary;
    onBack: () => void;
    onToggle: () => void;
}) => {
    const { data, error } = useLoad<Deck>(`/decks/${deck.id}`);
    return (
        <div className='sheet sheet-full'>
            <header className='glance-head'>
                {deck.commanderImage !== null && (
                    <img
                        alt={deck.commander ?? ''}
                        data-card={deck.commander ?? undefined}
                        src={imageURL(deck.commanderImage, 'thumb')}
                    />
                )}
                <div>
                    <h1>{deck.name}</h1>
                    <Identity colors={deck.colors} />
                </div>
            </header>
            <div className='sheet-body'>
                <ErrorText>{error}</ErrorText>
                {data !== null && (
                    <DeckOutline
                        candidates={data.candidates}
                        cards={data.cards}
                        content={data.content}
                    />
                )}
            </div>
            <footer className='sheet-foot glance-foot'>
                <label>
                    <input
                        checked={checked}
                        onChange={onToggle}
                        type='checkbox'
                    />
                    Add to this deck
                </label>
                <button className='primary' onClick={onBack} type='button'>
                    Back to decks
                </button>
            </footer>
        </div>
    );
};

export const DeckPicker = ({
    busy,
    card,
    decks,
    error,
    onCancel,
    onFile,
}: {
    busy: boolean;
    card: Card;
    decks: DeckSummary[];
    error: string | null;
    onCancel: () => void;
    onFile: (decks: DeckSummary[]) => void;
}) => {
    const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
    const [query, setQuery] = useState('');
    const [showAll, setShowAll] = useState(false);
    const [viewing, setViewing] = useState<DeckSummary | null>(null);

    useEffect(() => {
        const close = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') {
                return;
            }
            if (viewing === null) {
                onCancel();
            } else {
                setViewing(null);
            }
        };
        window.addEventListener('keydown', close);
        return () => {
            window.removeEventListener('keydown', close);
        };
    }, [onCancel, viewing]);

    const toggle = (id: string) => {
        const next = new Set(chosen);
        if (!next.delete(id)) {
            next.add(id);
        }
        setChosen(next);
    };

    const wanted = query.trim().toLowerCase();
    const found = [...decks].sort(byRecentUse).filter((deck) => {
        return deck.name.toLowerCase().includes(wanted);
    });
    const listed = found.filter((deck) => {
        return showAll || fits(card.colors, deck.colors) || chosen.has(deck.id);
    });
    const hidden = found.length - listed.length;
    const picked = decks.filter((deck) => {
        return chosen.has(deck.id);
    });
    const allChosen =
        listed.length > 0 &&
        listed.every((deck) => {
            return chosen.has(deck.id);
        });

    if (viewing !== null) {
        return (
            <div className='overlay'>
                <DeckGlance
                    checked={chosen.has(viewing.id)}
                    deck={viewing}
                    onBack={() => {
                        setViewing(null);
                    }}
                    onToggle={() => {
                        toggle(viewing.id);
                    }}
                />
            </div>
        );
    }
    return (
        <div className='overlay'>
            <div
                aria-label={`Choose decks for ${card.name}`}
                className='sheet'
                role='dialog'
            >
                <header className='sheet-head'>
                    <input
                        aria-label='Find a deck'
                        onChange={(event) => {
                            setQuery(event.target.value);
                        }}
                        placeholder='Find a deck'
                        type='search'
                        value={query}
                    />
                    <button className='link' onClick={onCancel} type='button'>
                        Cancel
                    </button>
                </header>
                <div className='sheet-body'>
                    {listed.length > 1 && (
                        <label className='pick-all'>
                            <input
                                checked={allChosen}
                                onChange={() => {
                                    const next = new Set(chosen);
                                    listed.forEach((deck) => {
                                        if (allChosen) {
                                            next.delete(deck.id);
                                        } else {
                                            next.add(deck.id);
                                        }
                                    });
                                    setChosen(next);
                                }}
                                type='checkbox'
                            />
                            Select all {listed.length}
                        </label>
                    )}
                    {listed.map((deck) => {
                        const state = whereIn(deck, card.name);
                        return (
                            <div
                                className={`pick ${chosen.has(deck.id) ? 'picked' : ''}`}
                                key={deck.id}
                            >
                                <label>
                                    <input
                                        checked={chosen.has(deck.id)}
                                        onChange={() => {
                                            toggle(deck.id);
                                        }}
                                        type='checkbox'
                                    />
                                    <span
                                        className='thumb'
                                        data-card={deck.commander ?? undefined}
                                    >
                                        {deck.commanderImage !== null && (
                                            <img
                                                alt=''
                                                src={imageURL(
                                                    deck.commanderImage,
                                                    'thumb',
                                                )}
                                            />
                                        )}
                                    </span>
                                    <span className='pick-name'>
                                        <strong>{deck.name}</strong>
                                        <span className='pick-line'>
                                            <Identity colors={deck.colors} />
                                            {state !== null && (
                                                <span className='muted small'>
                                                    {state}
                                                </span>
                                            )}
                                        </span>
                                    </span>
                                </label>
                                <button
                                    aria-label={`View ${deck.name}`}
                                    className='link'
                                    onClick={() => {
                                        setViewing(deck);
                                    }}
                                    type='button'
                                >
                                    View
                                </button>
                            </div>
                        );
                    })}
                    {decks.length === 0 && (
                        <p className='sheet-note muted'>
                            You have no decks yet. Make one on the Decks page.
                        </p>
                    )}
                    {hidden > 0 && (
                        <div className='pick-hidden'>
                            <span>
                                {hidden === 1
                                    ? '1 deck in other colors'
                                    : `${hidden} decks in other colors`}
                            </span>
                            <button
                                className='link'
                                onClick={() => {
                                    setShowAll(true);
                                }}
                                type='button'
                            >
                                Show
                            </button>
                        </div>
                    )}
                </div>
                <footer className='sheet-foot'>
                    <ErrorText>{error}</ErrorText>
                    <button
                        className='primary big'
                        disabled={picked.length === 0 || busy}
                        onClick={() => {
                            onFile(picked);
                        }}
                        type='button'
                    >
                        {picked.length === 0
                            ? 'Choose at least one deck'
                            : picked.length === 1
                              ? `File under ${picked[0]?.name ?? ''}`
                              : `File under ${picked.length} decks`}
                    </button>
                </footer>
            </div>
        </div>
    );
};
