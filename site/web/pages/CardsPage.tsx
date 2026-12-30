import { useEffect, useState } from 'react';
import type {
    Card,
    DeckSummary,
    InboxCard,
    Session,
} from '../../shared/types.ts';
import { api } from '../api.ts';
import {
    useAction,
    useLoad,
    useReturn,
    useSession,
    useTitle,
} from '../hooks.ts';
import { CardImage } from '../parts/card.tsx';
import { DeckPicker } from '../parts/DeckPicker.tsx';
import { ErrorText, Toast } from '../parts/feedback.tsx';

export const CardsPage = () => {
    useTitle('Cards');
    const session = useSession();
    const [query, setQuery] = useState('');
    const [wanted, setWanted] = useState('');
    const [card, setCard] = useState<Card | null>(null);
    const [filed, setFiled] = useState<string | null>(null);
    const decks = useLoad<DeckSummary[]>('/decks');
    const filing = useAction();
    const inbox = useLoad<InboxCard[]>('/boxes/inbox');
    const adding = useAction();
    useReturn(inbox.reload);
    const waiting = new Set(
        inbox.data?.map(({ name }) => {
            return name;
        }),
    );

    useEffect(() => {
        const timer = setTimeout(() => {
            setWanted(query.trim());
        }, 200);
        return () => {
            clearTimeout(timer);
        };
    }, [query]);
    const found = useLoad<Card[]>(
        wanted === '' ? null : `/cards?q=${encodeURIComponent(wanted)}`,
    );

    return (
        <main className='page'>
            <input
                aria-label='Find a card'
                autoFocus
                className='search-cards'
                onChange={(event) => {
                    setQuery(event.target.value);
                    setFiled(null);
                }}
                placeholder='Find a card'
                type='search'
                value={query}
            />
            {filed !== null && <Toast text={filed} />}
            <ErrorText>{found.error ?? adding.error}</ErrorText>
            {found.data?.length === 0 && (
                <p className='muted'>No cards found.</p>
            )}
            <div className='card-grid'>
                {(found.data ?? []).map((result) => {
                    return (
                        <div className='card-result' key={result.name}>
                            <CardImage card={result} size='grid' />
                            <button
                                className='outline'
                                onClick={() => {
                                    filing.setError(null);
                                    setCard(result);
                                }}
                                type='button'
                            >
                                Choose decks
                            </button>
                            <button
                                className='outline'
                                disabled={waiting.has(result.name)}
                                onClick={() => {
                                    void adding.run(async () => {
                                        session.set(
                                            await api<Session>(
                                                'POST',
                                                '/reviews/add',
                                                { name: result.name },
                                            ),
                                        );
                                        await inbox.reload();
                                    });
                                }}
                                type='button'
                            >
                                {waiting.has(result.name)
                                    ? 'In the inbox'
                                    : 'Add to inbox'}
                            </button>
                        </div>
                    );
                })}
            </div>
            {card !== null && (
                <DeckPicker
                    busy={filing.busy}
                    card={card}
                    decks={decks.data ?? []}
                    error={filing.error ?? decks.error}
                    onCancel={() => {
                        setCard(null);
                    }}
                    onFile={(chosen) => {
                        void filing.run(async () => {
                            await api('POST', '/cards/file', {
                                deckIDs: chosen.map((deck) => {
                                    return deck.id;
                                }),
                                names: [card.name],
                            });
                            setFiled(
                                `Filed ${card.name} under ${
                                    chosen.length === 1
                                        ? (chosen[0]?.name ?? '')
                                        : `${chosen.length} decks`
                                }`,
                            );
                            setCard(null);
                            await decks.reload();
                        });
                    }}
                />
            )}
        </main>
    );
};
