import { useState } from 'react';
import { useNavigate } from 'react-router';
import type { Color, ParsedDeck, Unmatched } from '../../shared/types.ts';
import { api } from '../api.ts';
import { useAction, useTitle } from '../hooks.ts';
import { IdentityPicker } from '../parts/colors.tsx';
import { ErrorText } from '../parts/feedback.tsx';
import { Corrections, correctionFor } from '../parts/PasteNames.tsx';

const STARTING_SECTIONS = ['Creatures', 'Spells', 'Lands'];

export const NewDeckPage = () => {
    useTitle('New deck');
    const navigate = useNavigate();
    const { busy, error, run } = useAction();
    const [name, setName] = useState('');
    const [colors, setColors] = useState<Color[] | null>(null);
    const [text, setText] = useState('');
    const [unmatched, setUnmatched] = useState<Unmatched[]>([]);
    const [fixes, setFixes] = useState<Record<string, string>>({});
    // what every name in the text that did not match a card stands for
    const [corrections, setCorrections] = useState<Record<string, string>>({});

    const submit = async () => {
        const latest = Object.fromEntries(
            unmatched.map((item) => {
                return [item.text, correctionFor(fixes, item)];
            }),
        );
        const all = {
            // a correction can be wrong and need one too
            ...Object.fromEntries(
                Object.entries(corrections).map(([from, to]) => {
                    return [from, latest[to] ?? to];
                }),
            ),
            ...latest,
        };
        const deck = await api<ParsedDeck>('POST', '/decks/parse', {
            corrections: all,
            text,
        });
        setCorrections(all);
        setFixes({});
        setUnmatched(deck.unmatched);
        if (deck.unmatched.length > 0) {
            return;
        }
        const filled = deck.sections.filter((section) => {
            return section.cards.length > 0;
        });
        const sections =
            filled.length > 0
                ? filled
                : STARTING_SECTIONS.map((title) => {
                      return { cards: [], name: title };
                  });
        const { id } = await api<{ id: string }>('POST', '/decks', {
            candidates: deck.candidates,
            content: {
                colors,
                commander: deck.commander,
                name,
                notes: '',
                primer: '',
                sections: sections.map((section, index) => {
                    return { ...section, id: `s${index + 1}` };
                }),
            },
        });
        await navigate(`/decks/${id}`, { replace: true });
    };

    return (
        // creating the deck leaves this page, and with it anything typed since
        <main className='page narrow' inert={busy}>
            <form
                className='form'
                onSubmit={(event) => {
                    event.preventDefault();
                    void run(submit);
                }}
            >
                <h1>New deck</h1>
                <label className='field'>
                    <span>Name</span>
                    <input
                        maxLength={100}
                        onChange={(event) => {
                            setName(event.target.value);
                        }}
                        required
                        value={name}
                    />
                </label>
                <div className='field'>
                    <span>Color identity</span>
                    <IdentityPicker colors={colors} onChange={setColors} />
                </div>
                {unmatched.length === 0 ? (
                    <label className='field'>
                        <span>Deck list</span>
                        <textarea
                            onChange={(event) => {
                                setText(event.target.value);
                            }}
                            placeholder='Paste text exported from deckstats, or leave this empty'
                            rows={12}
                            value={text}
                        />
                    </label>
                ) : (
                    <Corrections
                        fixes={fixes}
                        onChange={setFixes}
                        unmatched={unmatched}
                    />
                )}
                <ErrorText>{error}</ErrorText>
                <button className='primary big' disabled={busy} type='submit'>
                    Create deck
                </button>
                {unmatched.length > 0 && (
                    <button
                        className='outline'
                        onClick={() => {
                            setCorrections({});
                            setFixes({});
                            setUnmatched([]);
                        }}
                        type='button'
                    >
                        Back to the text
                    </button>
                )}
            </form>
        </main>
    );
};
