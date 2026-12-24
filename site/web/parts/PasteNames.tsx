import { useState } from 'react';
import type { Card, MatchResult, Unmatched } from '../../shared/types.ts';
import { api } from '../api.ts';
import { useAction } from '../hooks.ts';
import { ErrorText } from './feedback.tsx';

// Names that matched nothing, each with a box to correct it in. One that is
// left empty is given up on
export const Corrections = ({
    fixes,
    onChange,
    unmatched,
}: {
    fixes: Record<string, string>;
    onChange: (fixes: Record<string, string>) => void;
    unmatched: Unmatched[];
}) => {
    return (
        <div className='corrections'>
            <p>
                These did not match a card. Correct them, or clear the box to
                leave one out.
            </p>
            {unmatched.map(({ suggestion, text }) => {
                return (
                    <label key={text}>
                        <span>{text}</span>
                        <input
                            onChange={(event) => {
                                onChange({
                                    ...fixes,
                                    [text]: event.target.value,
                                });
                            }}
                            value={fixes[text] ?? suggestion ?? text}
                        />
                    </label>
                );
            })}
        </div>
    );
};

export const correctionFor = (
    fixes: Record<string, string>,
    { suggestion, text }: Unmatched,
) => {
    return (fixes[text] ?? suggestion ?? text).trim();
};

export const PasteNames = ({ onAdd }: { onAdd: (cards: Card[]) => void }) => {
    const { busy, error, run } = useAction();
    const [open, setOpen] = useState(false);
    const [text, setText] = useState('');
    const [unmatched, setUnmatched] = useState<Unmatched[]>([]);
    const [fixes, setFixes] = useState<Record<string, string>>({});

    const match = (names: string[]) => {
        void run(async () => {
            const result =
                names.length === 0
                    ? { cards: [], names: {}, unmatched: [] }
                    : await api<MatchResult>('POST', '/cards/match', { names });
            onAdd(result.cards);
            setText('');
            setFixes({});
            setUnmatched(result.unmatched);
            setOpen(result.unmatched.length > 0);
        });
    };

    if (!open) {
        return (
            <button
                className='link'
                onClick={() => {
                    setOpen(true);
                }}
                type='button'
            >
                Paste candidates
            </button>
        );
    }
    return (
        <div className='paste'>
            {unmatched.length > 0 ? (
                <Corrections
                    fixes={fixes}
                    onChange={setFixes}
                    unmatched={unmatched}
                />
            ) : (
                <textarea
                    aria-label='Card names, one on each line'
                    onChange={(event) => {
                        setText(event.target.value);
                    }}
                    placeholder='Card names, one on each line'
                    value={text}
                />
            )}
            <ErrorText>{error}</ErrorText>
            <div className='row'>
                <button
                    className='dark'
                    disabled={busy}
                    onClick={() => {
                        match(
                            (unmatched.length > 0
                                ? unmatched.map((item) => {
                                      return correctionFor(fixes, item);
                                  })
                                : text.split('\n').map((line) => {
                                      return line.trim();
                                  })
                            ).filter((name) => {
                                return name !== '';
                            }),
                        );
                    }}
                    type='button'
                >
                    Add
                </button>
                <button
                    className='outline'
                    onClick={() => {
                        setOpen(false);
                        setUnmatched([]);
                        setFixes({});
                    }}
                    type='button'
                >
                    Cancel
                </button>
            </div>
        </div>
    );
};
