import type { ReactNode } from 'react';

const Icon = ({ children }: { children: ReactNode }) => {
    return (
        <svg
            aria-hidden
            fill='none'
            height='16'
            stroke='currentColor'
            strokeLinecap='round'
            strokeLinejoin='round'
            strokeWidth='1.6'
            viewBox='0 0 16 16'
            width='16'
        >
            {children}
        </svg>
    );
};

export const PencilIcon = () => {
    return (
        <Icon>
            <path d='M2.5 13.5l.7-3 7.6-7.6a1.4 1.4 0 0 1 2 0l.3.3a1.4 1.4 0 0 1 0 2L5.5 12.8z' />
            <path d='M9.6 4.1l2.3 2.3' />
        </Icon>
    );
};

// an arrow into a tray
export const MoveIcon = () => {
    return (
        <Icon>
            <path d='M2 8h7.5M6.5 5l3 3-3 3' />
            <path d='M8 2.5h4a1.5 1.5 0 0 1 1.5 1.5v8a1.5 1.5 0 0 1-1.5 1.5H8' />
        </Icon>
    );
};

export const DownIcon = () => {
    return (
        <Icon>
            <path d='M4.5 6.5L8 10l3.5-3.5' />
        </Icon>
    );
};

export const CloseIcon = () => {
    return (
        <Icon>
            <path d='M4 4l8 8M12 4l-8 8' />
        </Icon>
    );
};

export const MenuIcon = () => {
    return (
        <Icon>
            <path d='M2.5 4h11M2.5 8h11M2.5 12h11' />
        </Icon>
    );
};
