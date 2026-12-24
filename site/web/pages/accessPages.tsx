import type { ReactNode, SyntheticEvent } from 'react';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { api } from '../api.ts';
import { useAction, useSession, useTitle } from '../hooks.ts';
import { ErrorText } from '../parts/feedback.tsx';
import { startOfDay, today } from './dates.ts';

const Field = ({
    autoComplete,
    hint,
    label,
    onChange,
    type = 'text',
    value,
}: {
    autoComplete?: string;
    hint?: string;
    label: string;
    onChange: (value: string) => void;
    type?: string;
    value: string;
}) => {
    return (
        <label className='field'>
            <span>{label}</span>
            <input
                autoCapitalize='none'
                autoComplete={autoComplete}
                onChange={(event) => {
                    onChange(event.target.value);
                }}
                required
                type={type}
                value={value}
            />
            {hint !== undefined && <span className='muted small'>{hint}</span>}
        </label>
    );
};

const Form = ({
    busy,
    button,
    children,
    error,
    onSubmit,
    title,
}: {
    busy: boolean;
    button: string;
    children?: ReactNode;
    error: string | null;
    onSubmit: () => void;
    title: string;
}) => {
    return (
        <form
            className='form'
            onSubmit={(event: SyntheticEvent) => {
                event.preventDefault();
                onSubmit();
            }}
        >
            <h1>{title}</h1>
            {children}
            <ErrorText>{error}</ErrorText>
            <button className='primary big' disabled={busy} type='submit'>
                {button}
            </button>
        </form>
    );
};

const Message = ({
    children,
    title,
}: {
    children: ReactNode;
    title: string;
}) => {
    return (
        <main className='page narrow'>
            <h1>{title}</h1>
            <p>{children}</p>
        </main>
    );
};

export const SignInPage = () => {
    useTitle('Sign in');
    const { refresh } = useSession();
    const { busy, error, run } = useAction();
    const [login, setLogin] = useState('');
    const [password, setPassword] = useState('');
    return (
        <main className='page narrow'>
            <Form
                busy={busy}
                button='Sign in'
                error={error}
                onSubmit={() => {
                    // staying on the same address shows the page that asked
                    // for the sign-in
                    void run(async () => {
                        await api('POST', '/sign-in', { login, password });
                        await refresh();
                    });
                }}
                title='Sign in'
            >
                <Field
                    autoComplete='username'
                    label='E-mail or username'
                    onChange={setLogin}
                    value={login}
                />
                <Field
                    autoComplete='current-password'
                    label='Password'
                    onChange={setPassword}
                    type='password'
                    value={password}
                />
            </Form>
            <p className='row'>
                <Link to='/sign-up'>Sign up</Link>
                <Link to='/forgot'>Forgot your password?</Link>
            </p>
        </main>
    );
};

export const SignUpPage = () => {
    useTitle('Sign up');
    const { busy, error, run } = useAction();
    const [email, setEmail] = useState('');
    const [sent, setSent] = useState(false);
    if (sent) {
        return (
            <Message title='Check your e-mail'>
                Open the link sent to {email} to finish signing up.
            </Message>
        );
    }
    return (
        <main className='page narrow'>
            <Form
                busy={busy}
                button='Send a link'
                error={error}
                onSubmit={() => {
                    void run(async () => {
                        await api('POST', '/sign-up', { email });
                        setSent(true);
                    });
                }}
                title='Sign up'
            >
                <Field
                    autoComplete='email'
                    label='E-mail'
                    onChange={setEmail}
                    type='email'
                    value={email}
                />
            </Form>
        </main>
    );
};

// Opening the link proves that the address belongs to whoever fills this in
export const ConfirmPage = () => {
    useTitle('Finish signing up');
    const { refresh } = useSession();
    const { busy, error, run } = useAction();
    const navigate = useNavigate();
    const [params] = useSearchParams();
    const [username, setUsername] = useState('');
    const [password, setPassword] = useState('');
    const [start, setStart] = useState(today());
    return (
        <main className='page narrow'>
            <Form
                busy={busy}
                button='Create account'
                error={error}
                onSubmit={() => {
                    void run(async () => {
                        await api('POST', '/confirm', {
                            inboxStart: startOfDay(start),
                            password,
                            token: params.get('token') ?? '',
                            username,
                        });
                        await refresh();
                        await navigate('/', { replace: true });
                    });
                }}
                title='Finish signing up'
            >
                <Field
                    autoComplete='username'
                    hint='Shown on your decks, which anybody can see'
                    label='Username'
                    onChange={setUsername}
                    value={username}
                />
                <Field
                    autoComplete='new-password'
                    hint='At least 8 characters'
                    label='Password'
                    onChange={setPassword}
                    type='password'
                    value={password}
                />
                <Field
                    hint='Your inbox starts with cards that arrived on this day'
                    label='Start date'
                    onChange={setStart}
                    type='date'
                    value={start}
                />
            </Form>
        </main>
    );
};

export const ForgotPage = () => {
    useTitle('Reset your password');
    const { busy, error, run } = useAction();
    const [email, setEmail] = useState('');
    const [sent, setSent] = useState(false);
    if (sent) {
        return (
            <Message title='Check your e-mail'>
                If {email} has an account, a link to reset its password is on
                the way.
            </Message>
        );
    }
    return (
        <main className='page narrow'>
            <Form
                busy={busy}
                button='Send a link'
                error={error}
                onSubmit={() => {
                    void run(async () => {
                        await api('POST', '/forgot', { email });
                        setSent(true);
                    });
                }}
                title='Reset your password'
            >
                <Field
                    autoComplete='email'
                    label='E-mail'
                    onChange={setEmail}
                    type='email'
                    value={email}
                />
            </Form>
        </main>
    );
};

export const ResetPage = () => {
    useTitle('Choose a new password');
    const { refresh } = useSession();
    const { busy, error, run } = useAction();
    const navigate = useNavigate();
    const [params] = useSearchParams();
    const [password, setPassword] = useState('');
    return (
        <main className='page narrow'>
            <Form
                busy={busy}
                button='Save'
                error={error}
                onSubmit={() => {
                    void run(async () => {
                        await api('POST', '/reset', {
                            password,
                            token: params.get('token') ?? '',
                        });
                        await refresh();
                        await navigate('/', { replace: true });
                    });
                }}
                title='Choose a new password'
            >
                <Field
                    autoComplete='new-password'
                    hint='At least 8 characters'
                    label='New password'
                    onChange={setPassword}
                    type='password'
                    value={password}
                />
            </Form>
        </main>
    );
};
