import { NavLink, Outlet } from 'react-router';
import { useSession } from '../hooks.ts';
import { Badge } from './Badge.tsx';

// The inbox, the spam, and the reprints, one at a time
export const InboxTabs = () => {
    const { counts } = useSession();
    return (
        <div className='boxes'>
            <div aria-label='Cards' className='tabs' role='navigation'>
                <NavLink end to='/'>
                    Inbox <Badge count={counts.inbox} waiting />
                </NavLink>
                <NavLink to='/spam'>
                    Spam <Badge count={counts.spam} waiting />
                </NavLink>
                <NavLink to='/reprints'>
                    Reprints <Badge count={counts.reprints} waiting />
                </NavLink>
            </div>
            <Outlet />
        </div>
    );
};
