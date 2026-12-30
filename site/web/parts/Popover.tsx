import type { ReactNode } from 'react';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { placeUnder } from './placing.ts';

// A button and the small window that it opens. The window is outside the page's
// content, so nothing that scrolls can cut it off. Pressing anything else or the
// Escape key closes it
export const Popover = ({
    button,
    children,
    className,
    label,
    onToggle,
    open,
}: {
    button: ReactNode;
    children: ReactNode;
    className: string;
    label: string;
    onToggle: (open: boolean) => void;
    open: boolean;
}) => {
    const anchor = useRef<HTMLButtonElement>(null);
    const panel = useRef<HTMLDivElement>(null);
    const toggle = useRef(onToggle);
    useEffect(() => {
        toggle.current = onToggle;
    });

    // what is in it can change its size, and the button can move
    useLayoutEffect(() => {
        const place = () => {
            if (anchor.current === null || panel.current === null) {
                return;
            }
            const { left, top } = placeUnder(
                anchor.current.getBoundingClientRect(),
                {
                    height: panel.current.offsetHeight,
                    width: panel.current.offsetWidth,
                },
                { height: window.innerHeight, width: window.innerWidth },
            );
            panel.current.style.left = `${left}px`;
            panel.current.style.top = `${top}px`;
        };
        if (!open) {
            return;
        }
        place();
        const resized = new ResizeObserver(place);
        if (panel.current !== null) {
            resized.observe(panel.current);
        }
        window.addEventListener('scroll', place, true);
        window.addEventListener('resize', place);
        return () => {
            resized.disconnect();
            window.removeEventListener('scroll', place, true);
            window.removeEventListener('resize', place);
        };
    });

    useEffect(() => {
        if (!open) {
            return;
        }
        const opener = anchor.current;
        const opened = panel.current;
        opener?.scrollIntoView({ block: 'nearest' });
        opened?.querySelector<HTMLElement>('input, button, a')?.focus();
        const press = (event: PointerEvent) => {
            if (
                event.target instanceof Node &&
                opener?.contains(event.target) !== true &&
                opened?.contains(event.target) !== true
            ) {
                toggle.current(false);
            }
        };
        const escape = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                opener?.focus();
                toggle.current(false);
            }
        };
        document.addEventListener('pointerdown', press, true);
        document.addEventListener('keydown', escape);
        return () => {
            document.removeEventListener('pointerdown', press, true);
            document.removeEventListener('keydown', escape);
        };
    }, [open]);

    return (
        <>
            <button
                aria-expanded={open}
                aria-haspopup='dialog'
                aria-label={label}
                className={className}
                onClick={() => {
                    onToggle(!open);
                }}
                ref={anchor}
                title={label}
                type='button'
            >
                {button}
            </button>
            {open &&
                createPortal(
                    <div
                        aria-label={label}
                        className='popover'
                        ref={panel}
                        role='dialog'
                    >
                        {children}
                    </div>,
                    document.body,
                )}
        </>
    );
};
