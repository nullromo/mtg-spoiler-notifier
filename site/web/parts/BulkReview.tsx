import { useId, useState } from 'react';
import type { Card } from '../../shared/types.ts';
import { useAction } from '../hooks.ts';
import { CardImage } from './card.tsx';
import { ErrorText, Toast } from './feedback.tsx';

type Item = {
    card: Card;
    // what the card is called in a selection
    id: string;
    note: string | null;
};

// How many cards something was done to, and how to take it back
export type Done = { count: number; undo: () => Promise<void> };

const howMany = (cards: number) => {
    return cards === 1 ? '1 card' : `${cards} cards`;
};

// Cards that are dismissed many at a time, or moved to the inbox
export const BulkReview = ({
    empty,
    items,
    onDismiss,
    onMove,
}: {
    empty: string;
    items: Item[];
    onDismiss: (ids: string[]) => Promise<Done>;
    onMove: (ids: string[]) => Promise<Done>;
}) => {
    const { busy, error, run } = useAction();
    const prefix = useId();
    const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
    const [last, setLast] = useState<(Done & { text: string }) | null>(null);
    const ids = items.map((item) => {
        return item.id;
    });
    const picked = ids.filter((id) => {
        return chosen.has(id);
    });
    const all = items.length > 0 && picked.length === items.length;

    const dismiss = async () => {
        const done = await onDismiss(picked.length > 0 ? picked : ids);
        setChosen(new Set());
        setLast({ ...done, text: `Dismissed ${howMany(done.count)}` });
    };
    const move = async () => {
        const done = await onMove(picked);
        setChosen(new Set());
        setLast({ ...done, text: `Moved ${howMany(done.count)} to the inbox` });
    };
    const undo = async (undone: Done) => {
        await undone.undo();
        setLast(null);
    };

    return (
        <main className='spam'>
            {items.length === 0 ? (
                <div className='review-empty'>
                    <h1>{empty}</h1>
                </div>
            ) : (
                <>
                    <label className='spam-all'>
                        <input
                            checked={all}
                            onChange={() => {
                                setChosen(new Set(all ? [] : ids));
                            }}
                            type='checkbox'
                        />
                        Select all
                    </label>
                    <div className='spam-cards'>
                        {items.map(({ card, id, note }) => {
                            const on = chosen.has(id);
                            const checkID = `${prefix}${id}`;
                            // without htmlFor, the label would press the first
                            // control in it, which can be the button that turns
                            // the card over
                            return (
                                <label
                                    className={on ? 'picked' : ''}
                                    htmlFor={checkID}
                                    key={id}
                                >
                                    <CardImage
                                        card={card}
                                        id={id}
                                        size='grid'
                                    />
                                    <span className='spam-check'>
                                        <input
                                            aria-label={`Select ${card.name}`}
                                            checked={on}
                                            id={checkID}
                                            onChange={() => {
                                                const next = new Set(chosen);
                                                if (!next.delete(id)) {
                                                    next.add(id);
                                                }
                                                setChosen(next);
                                            }}
                                            type='checkbox'
                                        />
                                        <span className='muted small'>
                                            {note}
                                        </span>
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
                            last.count === 0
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
                {items.length > 0 && (
                    <div className='review-actions'>
                        {picked.length > 0 && (
                            <button
                                className='outline big'
                                disabled={busy}
                                onClick={() => {
                                    void run(move);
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
                                void run(dismiss);
                            }}
                            type='button'
                        >
                            {picked.length > 0
                                ? `Dismiss ${picked.length}`
                                : `Dismiss all ${items.length}`}
                        </button>
                    </div>
                )}
            </div>
        </main>
    );
};
