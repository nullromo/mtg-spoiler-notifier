import { NavLink, Outlet } from 'react-router';
import { useSession } from '../hooks.ts';
import { Badge } from './Badge.tsx';

// The inbox and the spam, one at a time
export const InboxTabs = () => {
    const { counts } = useSession();
    return (
        <div className='boxes'>
            <div aria-label='Inbox and spam' className='tabs' role='navigation'>
                <NavLink end to='/'>
                    Inbox <Badge count={counts.inbox} waiting />
                </NavLink>
                <NavLink to='/spam'>
                    Spam <Badge count={counts.spam} waiting />
                </NavLink>
            </div>
            <Outlet />
        </div>
    );
};
