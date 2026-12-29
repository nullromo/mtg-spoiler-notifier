import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import type { Card, DeckContent, VersionSummary } from '../../shared/types.ts';
import { api } from '../api.ts';
import { formatTime, useAction, useLoad, useTitle } from '../hooks.ts';
import { DeckOutline } from '../parts/DeckOutline.tsx';
import { ErrorText, Loading } from '../parts/feedback.tsx';
import { keepDraft } from './draft.ts';

export const HistoryPage = () => {
    useTitle('History');
    const { id = '' } = useParams();
    const navigate = useNavigate();
    const versions = useLoad<VersionSummary[]>(`/decks/${id}/versions`);
    const { busy, error, run } = useAction();
    const [chosen, setChosen] = useState<number | null>(null);
    const newest = versions.data?.[0]?.number ?? null;
    const number = chosen ?? newest;
    const version = useLoad<{
        cards: Record<string, Card>;
        content: DeckContent;
    }>(number === null ? null : `/decks/${id}/versions/${number}`);
    if (versions.data === null) {
        return <Loading error={versions.error} />;
    }
    return (
        <main className='page history'>
            <div className='bar'>
                <h1>History</h1>
                <Link className='outline' to={`/decks/${id}`}>
                    Back to the deck
                </Link>
            </div>
            <div className='history-body'>
                <ul className='versions'>
                    {versions.data.map((item) => {
                        return (
                            <li key={item.number}>
                                <button
                                    aria-pressed={item.number === number}
                                    onClick={() => {
                                        setChosen(item.number);
                                    }}
                                    type='button'
                                >
                                    <strong>{formatTime(item.savedAt)}</strong>
                                    <span className='muted'>
                                        {item.size === 1
                                            ? '1 card'
                                            : `${item.size} cards`}
                                        {item.number === newest && ', current'}
                                    </span>
                                </button>
                            </li>
                        );
                    })}
                </ul>
                <div className='version'>
                    <ErrorText>{error ?? version.error}</ErrorText>
                    {version.data !== null && number !== null && (
                        <>
                            {number !== newest && (
                                <button
                                    className='primary'
                                    disabled={busy}
                                    onClick={() => {
                                        void run(async () => {
                                            await api(
                                                'POST',
                                                `/decks/${id}/versions/${number}/restore`,
                                            );
                                            // an unsaved edit was made to the
                                            // deck as it was before this
                                            keepDraft(id, null);
                                            await navigate(`/decks/${id}`);
                                        });
                                    }}
                                    type='button'
                                >
                                    Restore this version
                                </button>
                            )}
                            <h2 className='version-name'>
                                {version.data.content.name}
                            </h2>
                            <div className='version-cards'>
                                <DeckOutline
                                    candidates={[]}
                                    cards={version.data.cards}
                                    content={version.data.content}
                                />
                            </div>
                            {version.data.content.primer.trim() !== '' && (
                                <section className='outline-part'>
                                    <h2>Primer</h2>
                                    <p className='primer-text'>
                                        {version.data.content.primer}
                                    </p>
                                </section>
                            )}
                        </>
                    )}
                </div>
            </div>
        </main>
    );
};
