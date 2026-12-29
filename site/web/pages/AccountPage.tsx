import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import type { Session } from '../../shared/types.ts';
import { api } from '../api.ts';
import { useAction, useSession, useTitle } from '../hooks.ts';
import { ErrorText } from '../parts/feedback.tsx';
import { startOfDay, toDay } from './dates.ts';

export const AccountPage = () => {
    useTitle('Account');
    const session = useSession();
    const navigate = useNavigate();
    const details = useAction();
    const passwords = useAction();
    const removal = useAction();
    const [username, setUsername] = useState(session.user?.username ?? '');
    const [start, setStart] = useState(toDay(session.user?.inboxStart ?? ''));
    const [current, setCurrent] = useState('');
    const [password, setPassword] = useState('');
    const [removing, setRemoving] = useState(false);
    const [confirmation, setConfirmation] = useState('');
    const [saved, setSaved] = useState<'details' | 'password' | null>(null);
    if (session.user === null) {
        return null;
    }
    return (
        <main className='page narrow'>
            <div className='bar'>
                <h1>Account</h1>
                <button
                    className='outline'
                    onClick={() => {
                        void details.run(async () => {
                            await api('POST', '/sign-out');
                            await session.refresh();
                            await navigate('/sign-in');
                        });
                    }}
                    type='button'
                >
                    Sign out
                </button>
            </div>
            <p>
                {session.user.email}
                <br />
                <Link to={`/users/${session.user.username}`}>
                    Your public page
                </Link>
                <br />
                <Link to='/about'>About Spoilerpile</Link>
            </p>
            <form
                className='form'
                onSubmit={(event) => {
                    event.preventDefault();
                    setSaved(null);
                    void details.run(async () => {
                        session.set(
                            await api<Session>('PUT', '/account', {
                                inboxStart: startOfDay(start),
                                username,
                            }),
                        );
                        setSaved('details');
                    });
                }}
            >
                <label className='field'>
                    <span>Username</span>
                    <input
                        autoCapitalize='none'
                        onChange={(event) => {
                            setUsername(event.target.value);
                        }}
                        required
                        value={username}
                    />
                </label>
                <label className='field'>
                    <span>Start date</span>
                    <input
                        onChange={(event) => {
                            setStart(event.target.value);
                        }}
                        required
                        type='date'
                        value={start}
                    />
                    <span className='muted small'>
                        Your inbox shows cards that arrived on or after this day
                    </span>
                </label>
                <ErrorText>{details.error}</ErrorText>
                <button
                    className='primary'
                    disabled={details.busy}
                    type='submit'
                >
                    {saved === 'details' ? 'Saved' : 'Save'}
                </button>
            </form>
            <form
                className='form'
                onSubmit={(event) => {
                    event.preventDefault();
                    setSaved(null);
                    void passwords.run(async () => {
                        await api('PUT', '/account/password', {
                            current,
                            password,
                        });
                        setCurrent('');
                        setPassword('');
                        setSaved('password');
                    });
                }}
            >
                <h2>Password</h2>
                <input
                    autoComplete='username'
                    hidden
                    readOnly
                    value={session.user.username}
                />
                <label className='field'>
                    <span>Current password</span>
                    <input
                        autoComplete='current-password'
                        onChange={(event) => {
                            setCurrent(event.target.value);
                        }}
                        required
                        type='password'
                        value={current}
                    />
                </label>
                <label className='field'>
                    <span>New password</span>
                    <input
                        autoComplete='new-password'
                        onChange={(event) => {
                            setPassword(event.target.value);
                        }}
                        required
                        type='password'
                        value={password}
                    />
                </label>
                <ErrorText>{passwords.error}</ErrorText>
                <button
                    className='primary'
                    disabled={passwords.busy}
                    type='submit'
                >
                    {saved === 'password' ? 'Changed' : 'Change password'}
                </button>
            </form>
            <form
                className='form'
                onSubmit={(event) => {
                    event.preventDefault();
                    if (!removing) {
                        setRemoving(true);
                        return;
                    }
                    void removal.run(async () => {
                        await api('POST', '/account/delete', {
                            password: confirmation,
                        });
                        await session.refresh();
                        await navigate('/sign-in');
                    });
                }}
            >
                <h2>Delete account</h2>
                {removing && (
                    <>
                        <p>
                            This deletes your decks, candidates, notes, and
                            reviews. It cannot be undone.
                        </p>
                        <label className='field'>
                            <span>Password</span>
                            <input
                                autoComplete='current-password'
                                onChange={(event) => {
                                    setConfirmation(event.target.value);
                                }}
                                required
                                type='password'
                                value={confirmation}
                            />
                        </label>
                    </>
                )}
                <ErrorText>{removal.error}</ErrorText>
                <button
                    className='danger'
                    disabled={removal.busy}
                    type='submit'
                >
                    {removing ? 'Delete everything' : 'Delete account'}
                </button>
            </form>
        </main>
    );
};
