import { Link } from 'react-router';
import type { DeckSummary } from '../../shared/types.ts';
import { useLoad, useTitle } from '../hooks.ts';
import { DeckList } from '../parts/DeckList.tsx';
import { Loading } from '../parts/feedback.tsx';

export const DecksPage = () => {
    useTitle('Decks');
    const decks = useLoad<DeckSummary[]>('/decks');
    if (decks.data === null) {
        return <Loading error={decks.error} />;
    }
    return (
        <main className='page'>
            <DeckList
                action={
                    <Link className='primary' to='/decks/new'>
                        New deck
                    </Link>
                }
                decks={decks.data}
                title='Decks'
            />
        </main>
    );
};
