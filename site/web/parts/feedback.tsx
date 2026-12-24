import type { ReactNode } from 'react';

export const ErrorText = ({ children }: { children: ReactNode }) => {
    return children === null ? null : (
        <p className='error' role='alert'>
            {children}
        </p>
    );
};

export const Loading = ({ error }: { error?: string | null }) => {
    return (
        <main className='page'>
            {error === null || error === undefined ? (
                <p className='muted'>Loading...</p>
            ) : (
                <ErrorText>{error}</ErrorText>
            )}
        </main>
    );
};

export const Toast = ({
    onUndo,
    text,
}: {
    onUndo?: (() => void) | undefined;
    text: string;
}) => {
    return (
        <div className='toast' role='status'>
            <span>{text}</span>
            {onUndo !== undefined && (
                <button onClick={onUndo} type='button'>
                    Undo
                </button>
            )}
        </div>
    );
};
