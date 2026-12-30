import { useEffect, useId, useState } from 'react';
import type { Format } from '../../shared/formats.ts';
import type { Card } from '../../shared/types.ts';
import { useLoad } from '../hooks.ts';
import { Miniature } from './card.tsx';
import { Cost } from './colors.tsx';
import { know } from './knownCards.ts';
import { bannedIn } from './cardWarnings.ts';
import { Warnings } from './Warnings.tsx';

// A box that finds a card by part of its name. The ones that are present already
// are dimmed, and can still be picked
export const CardSearch = ({
    format,
    label,
    most = 10,
    onPick,
    present,
}: {
    format: Format | null;
    label: string;
    most?: number;
    onPick: (card: Card) => void;
    present: Set<string>;
}) => {
    const listID = useId();
    const [query, setQuery] = useState('');
    const [wanted, setWanted] = useState('');
    const [active, setActive] = useState(0);
    useEffect(() => {
        const timer = setTimeout(() => {
            setWanted(query.trim());
        }, 150);
        return () => {
            clearTimeout(timer);
        };
    }, [query]);
    const { data, error } = useLoad<Card[]>(
        wanted === '' ? null : `/cards?q=${encodeURIComponent(wanted)}`,
    );
    useEffect(() => {
        know(
            Object.fromEntries(
                (data ?? []).map((card) => {
                    return [card.name, card];
                }),
            ),
        );
    }, [data]);
    const current = query.trim() === wanted;
    const cards = query.trim() === '' ? [] : (data ?? []).slice(0, most);
    const pick = (card: Card) => {
        onPick(card);
        setQuery('');
        setActive(0);
    };
    return (
        <div className='card-search'>
            <input
                aria-activedescendant={
                    cards.length > 0 ? `${listID}-${active}` : undefined
                }
                aria-autocomplete='list'
                aria-controls={listID}
                aria-expanded={cards.length > 0}
                aria-label={label}
                onChange={(event) => {
                    setQuery(event.target.value);
                    setActive(0);
                }}
                onKeyDown={(event) => {
                    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                        event.preventDefault();
                        const step = event.key === 'ArrowDown' ? 1 : -1;
                        setActive(
                            Math.min(
                                Math.max(active + step, 0),
                                Math.max(cards.length - 1, 0),
                            ),
                        );
                    } else if (event.key === 'Escape' && query !== '') {
                        // the window that the box is in stays open
                        event.stopPropagation();
                        setQuery('');
                    } else if (event.key === 'Enter') {
                        event.preventDefault();
                        const card = cards[active];
                        // the results can still be the ones for what was typed
                        // a moment ago
                        if (card !== undefined && current) {
                            pick(card);
                        }
                    }
                }}
                placeholder={label}
                role='combobox'
                value={query}
            />
            {cards.length > 0 && (
                <ul id={listID} role='listbox'>
                    {cards.map((card, index) => {
                        return (
                            <li
                                aria-selected={index === active}
                                className={
                                    present.has(card.name) ? 'present' : ''
                                }
                                data-card={card.name}
                                id={`${listID}-${index}`}
                                key={card.name}
                                onMouseDown={(event) => {
                                    // keeps the focus in the box
                                    event.preventDefault();
                                    pick(card);
                                }}
                                role='option'
                            >
                                <span className='found-name'>
                                    <Miniature card={card} />
                                    {card.name}
                                    <Warnings
                                        warnings={bannedIn(format, card)}
                                    />
                                </span>
                                <Cost cost={card.cost} />
                            </li>
                        );
                    })}
                </ul>
            )}
            {query.trim() !== '' &&
                current &&
                (error !== null || data?.length === 0) && (
                    <p className='muted small'>{error ?? 'No cards found.'}</p>
                )}
        </div>
    );
};
