import type { ReactNode } from 'react';
import { useState } from 'react';
import { Link } from 'react-router';
import type { DeckSummary } from '../../shared/types.ts';
import { formatDate } from '../hooks.ts';
import { imageURL } from './card.tsx';
import { Identity } from './colors.tsx';

const SORTS = {
    candidates: (a: DeckSummary, b: DeckSummary) => {
        return b.candidates.length - a.candidates.length;
    },
    name: (a: DeckSummary, b: DeckSummary) => {
        return a.name.localeCompare(b.name);
    },
    saved: (a: DeckSummary, b: DeckSummary) => {
        return a.savedAt.localeCompare(b.savedAt);
    },
};

export const DeckList = ({
    action,
    decks,
    title,
}: {
    action?: ReactNode;
    decks: DeckSummary[];
    title: string;
}) => {
    const [query, setQuery] = useState('');
    const [sort, setSort] = useState<keyof typeof SORTS>('candidates');
    const wanted = query.trim().toLowerCase();
    const listed = decks
        .filter((deck) => {
            return [
                deck.name,
                ...deck.cards,
                ...deck.outside.flatMap((section) => {
                    return section.cards;
                }),
                ...deck.candidates,
            ].some((name) => {
                return name.toLowerCase().includes(wanted);
            });
        })
        .sort(SORTS[sort]);
    return (
        <>
            <div className='bar'>
                <h1>{title}</h1>
                <input
                    aria-label='Find a deck or a card'
                    onChange={(event) => {
                        setQuery(event.target.value);
                    }}
                    placeholder='Find a deck or a card'
                    type='search'
                    value={query}
                />
                <select
                    aria-label='Sort decks'
                    onChange={(event) => {
                        setSort(event.target.value as keyof typeof SORTS);
                    }}
                    value={sort}
                >
                    <option value='candidates'>Most candidates</option>
                    <option value='saved'>Longest since an update</option>
                    <option value='name'>Name</option>
                </select>
                {action}
            </div>
            <ul className='deck-list'>
                {listed.map((deck) => {
                    const waiting = deck.candidates.length;
                    return (
                        <li key={deck.id}>
                            <span className='thumb'>
                                {deck.commanderImage !== null && (
                                    <img
                                        alt={deck.commander ?? ''}
                                        loading='lazy'
                                        src={imageURL(
                                            deck.commanderImage,
                                            'thumb',
                                        )}
                                    />
                                )}
                            </span>
                            <span className='deck-name'>
                                <Link to={`/decks/${deck.id}`}>
                                    {deck.name}
                                </Link>
                                <Identity colors={deck.colors} />
                            </span>
                            <span className='deck-count'>
                                <span className={waiting > 0 ? 'waiting' : ''}>
                                    {waiting === 0
                                        ? 'No candidates'
                                        : waiting === 1
                                          ? '1 candidate'
                                          : `${waiting} candidates`}
                                </span>
                            </span>
                            <span className='deck-date muted'>
                                Updated {formatDate(deck.savedAt)}
                            </span>
                        </li>
                    );
                })}
            </ul>
            {listed.length === 0 && (
                <p className='muted'>
                    {decks.length === 0 ? 'No decks yet.' : 'No decks found.'}
                </p>
            )}
        </>
    );
};
