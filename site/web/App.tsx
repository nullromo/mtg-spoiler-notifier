import { useCallback, useEffect, useMemo, useState } from 'react';
import { NavLink, Navigate, Route, Routes, useLocation } from 'react-router';
import type { Session } from '../shared/types.ts';
import { api, messageOf } from './api.ts';
import { SessionContext, useReturn, useSession } from './hooks.ts';
import { AboutPage } from './pages/AboutPage.tsx';
import { AccountPage } from './pages/AccountPage.tsx';
import {
    ConfirmPage,
    ForgotPage,
    ResetPage,
    SignInPage,
    SignUpPage,
} from './pages/accessPages.tsx';
import { CardsPage } from './pages/CardsPage.tsx';
import { DeckPage } from './pages/DeckPage.tsx';
import { DecksPage } from './pages/DecksPage.tsx';
import { HistoryPage } from './pages/HistoryPage.tsx';
import { InboxPage } from './pages/InboxPage.tsx';
import { NewDeckPage } from './pages/NewDeckPage.tsx';
import { ProfilePage } from './pages/ProfilePage.tsx';
import { ReprintsPage } from './pages/ReprintsPage.tsx';
import { SpamPage } from './pages/SpamPage.tsx';
import { Badge } from './parts/Badge.tsx';
import { CardPopup } from './parts/CardPopup.tsx';
import { Loading } from './parts/feedback.tsx';
import { MenuIcon } from './parts/icons.tsx';
import { InboxTabs } from './parts/InboxTabs.tsx';
import { Popover } from './parts/Popover.tsx';

// The links that a narrow screen has no room for beside the others
const MORE = [
    { name: 'Account', path: '/account' },
    { name: 'About', path: '/about' },
];

const More = () => {
    const { pathname } = useLocation();
    const [open, setOpen] = useState(false);
    const here = MORE.some(({ path }) => {
        return path === pathname;
    });
    return (
        <Popover
            button={<MenuIcon />}
            className={here ? 'nav-more active' : 'nav-more'}
            label='Menu'
            onToggle={setOpen}
            open={open}
        >
            <div className='choices'>
                {MORE.map(({ name, path }) => {
                    return (
                        <NavLink
                            className='choice'
                            key={path}
                            onClick={() => {
                                setOpen(false);
                            }}
                            to={path}
                        >
                            {name}
                        </NavLink>
                    );
                })}
            </div>
        </Popover>
    );
};

const Menu = () => {
    const { counts, user } = useSession();
    const { pathname } = useLocation();
    return (
        <nav aria-label='Main'>
            <div className='nav-links'>
                {user === null ? (
                    <>
                        <NavLink to='/sign-in'>Sign in</NavLink>
                        <NavLink to='/sign-up'>Sign up</NavLink>
                    </>
                ) : (
                    <>
                        <NavLink
                            className={({ isActive }) => {
                                return isActive ||
                                    ['/reprints', '/spam'].includes(pathname)
                                    ? 'active'
                                    : '';
                            }}
                            end
                            to='/'
                        >
                            Inbox{' '}
                            <Badge
                                count={
                                    counts.inbox + counts.spam + counts.reprints
                                }
                                waiting
                            />
                        </NavLink>
                        <NavLink to='/decks'>
                            Decks <Badge count={counts.decks} />
                        </NavLink>
                        <NavLink to='/cards'>Cards</NavLink>
                    </>
                )}
            </div>
            <div className='brand'>
                <img alt='' src='/icon.svg' />
                Spoilerpile
            </div>
            <div className='nav-links nav-end'>
                <NavLink to='/about'>About</NavLink>
                {user !== null && <NavLink to='/account'>Account</NavLink>}
            </div>
            {user !== null && <More />}
        </nav>
    );
};

export const Pages = () => {
    const { user } = useSession();
    const { pathname } = useLocation();
    return (
        <Routes>
            <Route element={<AboutPage />} path='/about' />
            <Route element={<ConfirmPage />} path='/confirm' />
            <Route element={<ForgotPage />} path='/forgot' />
            <Route element={<ResetPage />} path='/reset' />
            <Route
                element={
                    user === null ? <SignInPage /> : <Navigate replace to='/' />
                }
                path='/sign-in'
            />
            <Route element={<SignUpPage />} path='/sign-up' />
            <Route
                element={<ProfilePage key={pathname} />}
                path='/users/:username'
            />
            {user !== null && (
                <>
                    <Route element={<InboxTabs />}>
                        <Route element={<InboxPage />} path='/' />
                        <Route element={<SpamPage />} path='/spam' />
                        <Route element={<ReprintsPage />} path='/reprints' />
                    </Route>
                    <Route element={<CardsPage />} path='/cards' />
                    <Route element={<DecksPage />} path='/decks' />
                    <Route element={<NewDeckPage />} path='/decks/new' />
                    <Route
                        element={<HistoryPage key={pathname} />}
                        path='/decks/:id/history'
                    />
                    <Route element={<AccountPage />} path='/account' />
                </>
            )}
            <Route element={<DeckPage key={pathname} />} path='/decks/:id' />
            <Route
                element={
                    user === null ? (
                        <SignInPage />
                    ) : (
                        <main className='page'>
                            <h1>Page not found</h1>
                        </main>
                    )
                }
                path='*'
            />
        </Routes>
    );
};

export const App = () => {
    const [session, setSession] = useState<Session | null>(null);
    const [error, setError] = useState<string | null>(null);

    const refresh = useCallback(async () => {
        setSession(await api<Session>('GET', '/session'));
    }, []);

    useEffect(() => {
        api<Session>('GET', '/session')
            .then(setSession)
            .catch((caught: unknown) => {
                setError(messageOf(caught));
            });
    }, []);

    useReturn(refresh);

    const state = useMemo(() => {
        return session === null
            ? null
            : { ...session, refresh, set: setSession };
    }, [refresh, session]);

    if (state === null) {
        return <Loading error={error} />;
    }
    return (
        <SessionContext value={state}>
            <Menu />
            <div className='screen'>
                <Pages />
            </div>
            <CardPopup />
        </SessionContext>
    );
};
