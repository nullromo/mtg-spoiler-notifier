import {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useState,
} from 'react';
import type { Session } from '../shared/types.ts';
import { api, messageOf } from './api.ts';

export type SessionState = Session & {
    refresh: () => Promise<void>;
    set: (session: Session) => void;
};

export const SessionContext = createContext<SessionState | null>(null);

export const useSession = () => {
    const session = useContext(SessionContext);
    if (session === null) {
        throw new Error('There is no session here.');
    }
    return session;
};

export type Loaded<T> = {
    data: T | null;
    error: string | null;
    reload: () => Promise<void>;
    set: (data: T) => void;
    // changes what is there at that moment, which can be newer than what the
    // page showed when somebody pressed a button
    update: (change: (data: T) => T) => void;
};

// Reads something from the server, and reads it again when the path changes. A
// null path reads nothing
export const useLoad = <T>(path: string | null): Loaded<T> => {
    const [state, setState] = useState<{
        data: T | null;
        error: string | null;
        path: string | null;
    }>({ data: null, error: null, path });

    const reload = useCallback(async () => {
        if (path === null) {
            return;
        }
        try {
            const data = await api<T>('GET', path);
            setState({ data, error: null, path });
        } catch (error) {
            // what was read before is still worth showing
            setState((current) => {
                return {
                    data: current.path === path ? current.data : null,
                    error: messageOf(error),
                    path,
                };
            });
        }
    }, [path]);

    useEffect(() => {
        let current = true;
        if (path !== null) {
            api<T>('GET', path)
                .then((data) => {
                    if (current) {
                        setState({ data, error: null, path });
                    }
                })
                .catch((error: unknown) => {
                    if (current) {
                        setState({ data: null, error: messageOf(error), path });
                    }
                });
        }
        return () => {
            current = false;
        };
    }, [path]);

    const set = useCallback(
        (data: T) => {
            setState({ data, error: null, path });
        },
        [path],
    );
    const update = useCallback(
        (change: (data: T) => T) => {
            setState((current) => {
                return current.data === null || current.path !== path
                    ? current
                    : { ...current, data: change(current.data) };
            });
        },
        [path],
    );

    // what was loaded for another path is not shown for this one
    const fresh = state.path === path;
    return {
        data: fresh ? state.data : null,
        error: fresh ? state.error : null,
        reload,
        set,
        update,
    };
};

// Runs one action at a time, and keeps the message of the last one that failed
export const useAction = () => {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const run = useCallback(async (action: () => Promise<void>) => {
        setBusy(true);
        setError(null);
        try {
            await action();
        } catch (caught) {
            setError(messageOf(caught));
        } finally {
            setBusy(false);
        }
    }, []);
    return { busy, error, run, setError };
};

// Runs something when the page is shown again after being in the background.
// New cards can arrive in the meantime
export const useReturn = (action: () => Promise<void>) => {
    useEffect(() => {
        const update = () => {
            if (document.visibilityState === 'visible') {
                action().catch(() => {
                    // everything stays as it was until the next time
                });
            }
        };
        document.addEventListener('visibilitychange', update);
        return () => {
            document.removeEventListener('visibilitychange', update);
        };
    }, [action]);
};

export const useTitle = (title: string) => {
    useEffect(() => {
        document.title = `${title} - Spoiler Inbox`;
    }, [title]);
};

export const formatDate = (iso: string) => {
    return new Date(iso).toLocaleDateString('en-US', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
    });
};

export const formatTime = (iso: string) => {
    return new Date(iso).toLocaleString('en-US', {
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        month: 'short',
        year: 'numeric',
    });
};
