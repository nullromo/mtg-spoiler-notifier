import { useEffect, useRef, useState } from 'react';
import type {
    DeckSummary,
    Dismissed,
    Filed,
    InboxCard,
    Session,
} from '../../shared/types.ts';
import { api, messageOf } from '../api.ts';
import {
    useAction,
    useLoad,
    useReturn,
    useSession,
    useTitle,
} from '../hooks.ts';
import { CardImage, imageURL } from '../parts/card.tsx';
import { DeckPicker } from '../parts/DeckPicker.tsx';
import { ErrorText, Loading, Toast } from '../parts/feedback.tsx';

export const InboxPage = () => {
    useTitle('Inbox');
    const session = useSession();
    const inbox = useLoad<InboxCard[]>('/boxes/inbox');
    const decks = useLoad<DeckSummary[]>('/decks');
    const filing = useAction();
    const [error, setError] = useState<string | null>(null);
    const [last, setLast] = useState<{
        action: 'dismiss' | 'file';
        card: InboxCard;
        deckIDs: string[];
        text: string;
    } | null>(null);
    // The card that decks are being chosen for. The inbox can change while the
    // picker is open, and then another card is first
    const [picked, setPicked] = useState<InboxCard | null>(null);
    // The latest dismissal, until the server answers. Undoing waits for it,
    // because the server could otherwise see the two in the wrong order
    const dismissing = useRef<Promise<void>>(Promise.resolve());

    const upcoming = inbox.data?.[1]?.front ?? null;
    useEffect(() => {
        if (upcoming !== null) {
            new Image().src = imageURL(upcoming, 'display');
        }
    }, [upcoming]);

    useReturn(inbox.reload);
    if (inbox.data === null) {
        return <Loading error={inbox.error} />;
    }
    const cards = inbox.data;
    const card = cards[0];

    const takeOut = (taken: InboxCard) => {
        inbox.update((current) => {
            return current.filter((other) => {
                return other.name !== taken.name;
            });
        });
    };
    const putBack = (returned: InboxCard) => {
        inbox.update((current) => {
            return [
                returned,
                ...current.filter((other) => {
                    return other.name !== returned.name;
                }),
            ];
        });
    };

    // The next card shows right away. If the server does not answer that the
    // review was stored, the card comes back so that it is not lost
    const dismiss = async (dismissed: InboxCard) => {
        setError(null);
        takeOut(dismissed);
        setLast({
            action: 'dismiss',
            card: dismissed,
            deckIDs: [],
            text: `Dismissed ${dismissed.name}`,
        });
        try {
            const answer = await api<Dismissed>('POST', '/reviews/dismiss', {
                box: 'inbox',
                names: [dismissed.name],
            });
            session.set(answer.session);
        } catch (caught) {
            setLast((current) => {
                return current?.card.name === dismissed.name ? null : current;
            });
            setError(
                `${dismissed.name} was not dismissed. ${messageOf(caught)}`,
            );
            putBack(dismissed);
        }
    };

    const undo = async (undone: NonNullable<typeof last>) => {
        setError(null);
        await dismissing.current;
        try {
            session.set(
                await api<Session>('POST', '/reviews/undo', {
                    action: undone.action,
                    deckIDs: undone.deckIDs,
                    names: [undone.card.name],
                }),
            );
            setLast(null);
            putBack(undone.card);
            await decks.reload();
        } catch (caught) {
            setError(messageOf(caught));
        }
    };

    const file = async (filed: InboxCard, chosen: DeckSummary[]) => {
        const answer = await api<Filed>('POST', '/reviews/file', {
            deckIDs: chosen.map((deck) => {
                return deck.id;
            }),
            name: filed.name,
        });
        session.set(answer.session);
        takeOut(filed);
        setPicked(null);
        setError(null);
        setLast({
            action: 'file',
            card: filed,
            deckIDs: answer.deckIDs,
            text: `Filed ${filed.name} under ${
                chosen.length === 1
                    ? (chosen[0]?.name ?? '')
                    : `${chosen.length} decks`
            }`,
        });
        await decks.reload();
    };

    return (
        <main className='review'>
            {card === undefined ? (
                <div className='review-empty'>
                    <h1>No new cards</h1>
                    <p className='muted'>
                        You have reviewed everything in your inbox.
                    </p>
                </div>
            ) : (
                <div className='review-card' key={card.name}>
                    <CardImage card={card} size='display' />
                    <div className='review-about muted'>
                        <span>{card.set}</span>
                        <span>
                            {card.gone && 'No longer on Scryfall. '}
                            <a href={card.url} rel='noreferrer' target='_blank'>
                                Scryfall
                            </a>
                        </span>
                    </div>
                </div>
            )}
            <div className='review-messages'>
                <ErrorText>{error}</ErrorText>
                {last !== null && (
                    <Toast
                        onUndo={() => {
                            void undo(last);
                        }}
                        text={last.text}
                    />
                )}
            </div>
            {card !== undefined && (
                <div className='review-actions'>
                    <button
                        className='outline big'
                        onClick={() => {
                            dismissing.current = dismiss(card);
                        }}
                        type='button'
                    >
                        Dismiss
                    </button>
                    <button
                        className='primary big'
                        onClick={() => {
                            filing.setError(null);
                            setPicked(card);
                        }}
                        type='button'
                    >
                        Choose decks
                    </button>
                </div>
            )}
            {picked !== null && (
                <DeckPicker
                    busy={filing.busy}
                    card={picked}
                    decks={decks.data ?? []}
                    error={filing.error ?? decks.error}
                    onCancel={() => {
                        setPicked(null);
                    }}
                    onFile={(chosen) => {
                        void filing.run(async () => {
                            await file(picked, chosen);
                        });
                    }}
                />
            )}
        </main>
    );
};
