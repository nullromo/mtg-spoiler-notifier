import type {
    Added,
    Dismissed,
    Moved,
    Reprint,
    Session,
} from '../../shared/types.ts';
import { api } from '../api.ts';
import { useLoad, useReturn, useSession, useTitle } from '../hooks.ts';
import { BulkReview } from '../parts/BulkReview.tsx';
import { Loading } from '../parts/feedback.tsx';

export const ReprintsPage = () => {
    useTitle('Reprints');
    const session = useSession();
    const reprints = useLoad<Reprint[]>('/reprints');
    useReturn(reprints.reload);
    if (reprints.data === null) {
        return <Loading error={reprints.error} />;
    }
    const undo = async (ids: string[], added: Added[]) => {
        session.set(
            await api<Session>('POST', '/reprints/undo', { added, ids }),
        );
        await reprints.reload();
    };

    return (
        <BulkReview
            empty='No reprints'
            items={reprints.data.map((card) => {
                return {
                    card,
                    id: card.id,
                    note: `${card.reason}, ${card.set}`,
                };
            })}
            onDismiss={async (ids) => {
                const { dismissed, session: next } = await api<Dismissed>(
                    'POST',
                    '/reprints/dismiss',
                    { ids },
                );
                session.set(next);
                await reprints.reload();
                return {
                    count: dismissed.length,
                    undo: async () => {
                        await undo(dismissed, []);
                    },
                };
            }}
            onMove={async (ids) => {
                const { added, session: next } = await api<Moved>(
                    'POST',
                    '/reprints/move',
                    { ids },
                );
                session.set(next);
                await reprints.reload();
                return {
                    count: ids.length,
                    undo: async () => {
                        await undo(ids, added);
                    },
                };
            }}
        />
    );
};
