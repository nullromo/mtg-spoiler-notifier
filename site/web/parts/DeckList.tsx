import type { ReactNode } from 'react';
import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import {
    Link,
    NavigationType,
    useLocation,
    useNavigationType,
} from 'react-router';
import type { DeckSummary } from '../../shared/types.ts';
import { formatDate } from '../hooks.ts';
import { scrollTo, scrolledTo } from '../scrolling.ts';
import { imageURL } from './card.tsx';
import { ColorFilter, Identity } from './colors.tsx';
import type { DeckListView, Sort } from './deckListView.ts';
import {
    SORT_NAMES,
    START,
    findView,
    keepView,
    listDecks,
    startSort,
} from './deckListView.ts';

export const DeckList = ({
    action,
    decks,
    title,
}: {
    action?: ReactNode;
    decks: DeckSummary[];
    title: string;
}) => {
    const location = useLocation();
    const { pathname } = location;
    const wentBack =
        useNavigationType() === NavigationType.Pop ||
        (location.state as { back?: boolean } | null)?.back === true;
    const [kept] = useState(() => {
        const found = wentBack ? findView() : null;
        return found?.path === pathname ? found : null;
    });
    const [view, setView] = useState<DeckListView>(kept ?? START);
    useLayoutEffect(() => {
        if (kept !== null) {
            scrollTo(kept.top);
        }
    }, [kept]);
    const keep = useCallback(() => {
        keepView({ ...view, path: pathname, top: scrolledTo() });
    }, [pathname, view]);
    useEffect(keep, [keep]);
    const change = (changed: Partial<DeckListView>) => {
        setView({ ...view, ...changed });
    };
    const listed = listDecks(decks, view);
    return (
        <>
            <div className='bar'>
                <h1>{title}</h1>
                {action}
            </div>
            <div className='bar'>
                <input
                    aria-label='Find a deck or a card'
                    onChange={(event) => {
                        change({ query: event.target.value });
                    }}
                    placeholder='Find a deck or a card'
                    type='search'
                    value={view.query}
                />
                <ColorFilter
                    chosen={view.colors}
                    onChange={(colors) => {
                        change({ colors });
                    }}
                />
                <div className='sort'>
                    <label>
                        <span>Sort by</span>
                        <select
                            onChange={(event) => {
                                change(startSort(event.target.value as Sort));
                            }}
                            value={view.sort}
                        >
                            {SORT_NAMES.map(([sort, name]) => {
                                return (
                                    <option key={sort} value={sort}>
                                        {name}
                                    </option>
                                );
                            })}
                        </select>
                    </label>
                    <button
                        className='outline'
                        onClick={() => {
                            change({ descending: !view.descending });
                        }}
                        type='button'
                    >
                        {view.descending
                            ? '\u2193 Descending'
                            : '\u2191 Ascending'}
                    </button>
                </div>
            </div>
            <ul className='deck-list'>
                {listed.map((deck) => {
                    const waiting = deck.candidates.length;
                    return (
                        <li key={deck.id}>
                            <span
                                className='thumb'
                                data-card={deck.commander ?? undefined}
                            >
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
                            <Link
                                className='deck-name'
                                onClick={keep}
                                to={`/decks/${deck.id}`}
                            >
                                {deck.name}
                            </Link>
                            <Identity colors={deck.colors} />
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
                                <span>
                                    Updated {formatDate(deck.updatedAt)}
                                </span>
                                <span>
                                    Created {formatDate(deck.createdAt)}
                                </span>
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
