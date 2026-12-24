import { useState } from 'react';
import type { Dismissed, InboxCard, Session } from '../../shared/types.ts';
import { api } from '../api.ts';
import {
    useAction,
    useLoad,
    useReturn,
    useSession,
    useTitle,
} from '../hooks.ts';
import { CardImage } from '../parts/card.tsx';
import { ErrorText, Loading, Toast } from '../parts/feedback.tsx';

const count = (cards: number) => {
    return cards === 1 ? '1 card' : `${cards} cards`;
};

export const SpamPage = () => {
    useTitle('Spam');
    const session = useSession();
    const spam = useLoad<InboxCard[]>('/boxes/spam');
    const { busy, error, run } = useAction();
    const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
    const [last, setLast] = useState<{
        action: 'dismiss' | 'move';
        names: string[];
        text: string;
    } | null>(null);
    useReturn(spam.reload);
    if (spam.data === null) {
        return <Loading error={spam.error} />;
    }
    const cards = spam.data;
    const picked = cards
        .map((card) => {
            return card.name;
        })
        .filter((name) => {
            return chosen.has(name);
        });
    const all = cards.length > 0 && picked.length === cards.length;

    const dismiss = async (names: string[]) => {
        const answer = await api<Dismissed>('POST', '/reviews/dismiss', {
            box: 'spam',
            names,
        });
        session.set(answer.session);
        setChosen(new Set());
        setLast({
            action: 'dismiss',
            names: answer.dismissed,
            text: `Dismissed ${count(answer.dismissed.length)}`,
        });
        await spam.reload();
    };
    const move = async (names: string[]) => {
        session.set(await api<Session>('POST', '/reviews/move', { names }));
        setChosen(new Set());
        setLast({
            action: 'move',
            names,
            text: `Moved ${count(names.length)} to the inbox`,
        });
        await spam.reload();
    };
    const undo = async (undone: NonNullable<typeof last>) => {
        session.set(
            await api<Session>('POST', '/reviews/undo', {
                action: undone.action,
                deckIDs: [],
                names: undone.names,
            }),
        );
        setLast(null);
        await spam.reload();
    };

    return (
        <main className='spam'>
            {cards.length === 0 ? (
                <div className='review-empty'>
                    <h1>No spam</h1>
                </div>
            ) : (
                <>
                    <label className='spam-all'>
                        <input
                            checked={all}
                            onChange={() => {
                                setChosen(
                                    new Set(
                                        all
                                            ? []
                                            : cards.map((card) => {
                                                  return card.name;
                                              }),
                                    ),
                                );
                            }}
                            type='checkbox'
                        />
                        Select all
                    </label>
                    <div className='spam-cards'>
                        {cards.map((card) => {
                            const on = chosen.has(card.name);
                            return (
                                <label
                                    className={on ? 'picked' : ''}
                                    key={card.name}
                                >
                                    <CardImage card={card} size='grid' />
                                    <span className='spam-check'>
                                        <input
                                            aria-label={`Select ${card.name}`}
                                            checked={on}
                                            onChange={() => {
                                                const next = new Set(chosen);
                                                if (!next.delete(card.name)) {
                                                    next.add(card.name);
                                                }
                                                setChosen(next);
                                            }}
                                            type='checkbox'
                                        />
                                    </span>
                                    <span className='muted small'>
                                        {card.spamReason}
                                    </span>
                                </label>
                            );
                        })}
                    </div>
                </>
            )}
            <div className='spam-foot'>
                <ErrorText>{error}</ErrorText>
                {last !== null && (
                    <Toast
                        onUndo={
                            last.names.length === 0
                                ? undefined
                                : () => {
                                      void run(async () => {
                                          await undo(last);
                                      });
                                  }
                        }
                        text={last.text}
                    />
                )}
                {cards.length > 0 && (
                    <div className='review-actions'>
                        {picked.length > 0 && (
                            <button
                                className='outline big'
                                disabled={busy}
                                onClick={() => {
                                    void run(async () => {
                                        await move(picked);
                                    });
                                }}
                                type='button'
                            >
                                Move to inbox
                            </button>
                        )}
                        <button
                            className='dark big'
                            disabled={busy}
                            onClick={() => {
                                const names =
                                    picked.length > 0
                                        ? picked
                                        : cards.map((card) => {
                                              return card.name;
                                          });
                                void run(async () => {
                                    await dismiss(names);
                                });
                            }}
                            type='button'
                        >
                            {picked.length > 0
                                ? `Dismiss ${picked.length}`
                                : `Dismiss all ${cards.length}`}
                        </button>
                    </div>
                )}
            </div>
        </main>
    );
};
