import type { Dismissed, InboxCard, Session } from '../../shared/types.ts';
import { api } from '../api.ts';
import { useLoad, useReturn, useSession, useTitle } from '../hooks.ts';
import { BulkReview } from '../parts/BulkReview.tsx';
import { Loading } from '../parts/feedback.tsx';

export const SpamPage = () => {
    useTitle('Spam');
    const session = useSession();
    const spam = useLoad<InboxCard[]>('/boxes/spam');
    useReturn(spam.reload);
    if (spam.data === null) {
        return <Loading error={spam.error} />;
    }
    const undo = async (action: 'dismiss' | 'move', names: string[]) => {
        session.set(
            await api<Session>('POST', '/reviews/undo', {
                action,
                deckIDs: [],
                names,
            }),
        );
        await spam.reload();
    };

    return (
        <BulkReview
            empty='No spam'
            items={spam.data.map((card) => {
                return { card, id: card.name, note: card.spamReason };
            })}
            onDismiss={async (names) => {
                const answer = await api<Dismissed>(
                    'POST',
                    '/reviews/dismiss',
                    { box: 'spam', names },
                );
                session.set(answer.session);
                await spam.reload();
                return {
                    count: answer.dismissed.length,
                    undo: async () => {
                        await undo('dismiss', answer.dismissed);
                    },
                };
            }}
            onMove={async (names) => {
                session.set(
                    await api<Session>('POST', '/reviews/move', { names }),
                );
                await spam.reload();
                return {
                    count: names.length,
                    undo: async () => {
                        await undo('move', names);
                    },
                };
            }}
        />
    );
};
