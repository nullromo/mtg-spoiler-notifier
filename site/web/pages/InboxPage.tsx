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
import { InboxList } from '../parts/InboxList.tsx';
import { cardBelow, nextAfter, putBack, without } from './inbox.ts';

export const InboxPage = () => {
    useTitle('Inbox');
    const session = useSession();
    const inbox = useLoad<InboxCard[]>('/boxes/inbox');
    const decks = useLoad<DeckSummary[]>('/decks');
    const filing = useAction();
    const [error, setError] = useState<string | null>(null);
    const [last, setLast] = useState<{
        action: 'dismiss' | 'file';
        // the card that was under this one in the list
        below: string | null;
        card: InboxCard;
        deckIDs: string[];
        text: string;
    } | null>(null);
    // The card that decks are being chosen for. The inbox can change while the
    // picker is open, and then another card is first
    const [picked, setPicked] = useState<InboxCard | null>(null);
    // The card to show, by name. Without one that is in the inbox, the first
    // card is shown
    const [chosen, setChosen] = useState<string | null>(null);
    // The latest dismissal, until the server answers. Undoing waits for it,
    // because the server could otherwise see the two in the wrong order
    const dismissing = useRef<Promise<void>>(Promise.resolve());

    const cards = inbox.data ?? [];
    const card =
        cards.find((other) => {
            return other.name === chosen;
        }) ?? cards[0];
    const next = card === undefined ? null : nextAfter(cards, card.name);
    const upcoming = next?.front ?? null;
    useEffect(() => {
        if (upcoming !== null) {
            new Image().src = imageURL(upcoming, 'display');
        }
    }, [upcoming]);

    useReturn(inbox.reload);
    if (inbox.data === null) {
        return <Loading error={inbox.error} />;
    }

    const returnCard = (returned: InboxCard, below: string | null) => {
        inbox.update((current) => {
            return putBack(current, returned, below);
        });
        setChosen(returned.name);
    };

    // The next card shows right away. If the server does not answer that the
    // review was stored, the card comes back so that it is not lost
    const dismiss = async (dismissed: InboxCard) => {
        const below = cardBelow(cards, dismissed.name)?.name ?? null;
        setError(null);
        inbox.update((current) => {
            return without(current, dismissed.name);
        });
        setChosen(next?.name ?? null);
        setLast({
            action: 'dismiss',
            below,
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
            returnCard(dismissed, below);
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
            returnCard(undone.card, undone.below);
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
        inbox.update((current) => {
            return without(current, filed.name);
        });
        if (filed.name === card?.name) {
            setChosen(next?.name ?? null);
        }
        setPicked(null);
        setError(null);
        setLast({
            action: 'file',
            below: cardBelow(cards, filed.name)?.name ?? null,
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
        <div className='inbox'>
            {cards.length > 0 && (
                <InboxList
                    cards={cards}
                    current={card?.name ?? null}
                    onChoose={(jumped) => {
                        setChosen(jumped.name);
                    }}
                />
            )}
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
                                <a
                                    href={card.url}
                                    rel='noreferrer'
                                    target='_blank'
                                >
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
                            className='outline big'
                            disabled={next === null}
                            onClick={() => {
                                setChosen(next?.name ?? null);
                            }}
                            type='button'
                        >
                            Skip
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
        </div>
    );
};
