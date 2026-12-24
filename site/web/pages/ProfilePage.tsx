import { useParams } from 'react-router';
import type { Profile } from '../../shared/types.ts';
import { useLoad, useTitle } from '../hooks.ts';
import { DeckList } from '../parts/DeckList.tsx';
import { Loading } from '../parts/feedback.tsx';

export const ProfilePage = () => {
    const { username = '' } = useParams();
    useTitle(username);
    const profile = useLoad<Profile>(`/users/${encodeURIComponent(username)}`);
    if (profile.data === null) {
        return <Loading error={profile.error} />;
    }
    return (
        <main className='page'>
            <DeckList
                decks={profile.data.decks}
                title={profile.data.username}
            />
        </main>
    );
};
