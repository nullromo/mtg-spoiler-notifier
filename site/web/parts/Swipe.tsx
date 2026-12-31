import type { PointerEvent, ReactNode } from 'react';
import { useRef } from 'react';
import { swipeOf } from './swipe.ts';

// how far a finger moves before it is clear that it is not a tap
const SLACK = 8;

// Lets a finger push something sideways to get to what comes before or after
// it. It follows the finger, but barely moves when there is nothing on that side
export const Swipe = ({
    children,
    from,
    onNext,
    onPrevious,
}: {
    children: ReactNode;
    // the side that it comes in from when it shows up
    from: 'next' | 'previous' | null;
    onNext: (() => void) | null;
    onPrevious: (() => void) | null;
}) => {
    const held = useRef<{
        at: number;
        id: number;
        moving: boolean;
        x: number;
    } | null>(null);

    const push = (element: HTMLElement, distance: number | null) => {
        if (distance === null) {
            element.style.removeProperty('--pushed');
            delete element.dataset.held;
            return;
        }
        const free = distance < 0 ? onNext !== null : onPrevious !== null;
        element.style.setProperty(
            '--pushed',
            `${free ? distance : distance / 6}px`,
        );
        element.dataset.held = '';
    };
    const letGo = (event: PointerEvent<HTMLElement>) => {
        const start = held.current;
        if (start?.id !== event.pointerId) {
            return;
        }
        held.current = null;
        push(event.currentTarget, null);
        if (!start.moving || event.type === 'pointercancel') {
            return;
        }
        const swipe = swipeOf(
            event.clientX - start.x,
            event.timeStamp - start.at,
        );
        if (swipe === 'next') {
            onNext?.();
        } else if (swipe === 'previous') {
            onPrevious?.();
        }
    };
    return (
        <div
            className='swipe'
            data-from={from}
            onPointerCancel={letGo}
            onPointerDown={(event) => {
                if (event.pointerType !== 'mouse' && event.isPrimary) {
                    held.current = {
                        at: event.timeStamp,
                        id: event.pointerId,
                        moving: false,
                        x: event.clientX,
                    };
                }
            }}
            onPointerMove={(event) => {
                const start = held.current;
                if (start?.id !== event.pointerId) {
                    return;
                }
                const distance = event.clientX - start.x;
                if (!start.moving && Math.abs(distance) > SLACK) {
                    start.moving = true;
                    // a button that it started on is not pressed
                    event.currentTarget.setPointerCapture(event.pointerId);
                }
                if (start.moving) {
                    push(event.currentTarget, distance);
                }
            }}
            onPointerUp={letGo}
        >
            {children}
        </div>
    );
};
