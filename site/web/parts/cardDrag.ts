import type { PointerEvent as Press, RefObject } from 'react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { DeckCard } from '../../shared/types.ts';
import { scrollSpeed } from './placing.ts';

// Dragging a card from one section of a deck to another. The card itself moves
// with the mouse, and leaves an empty place behind until it is let go. The page
// draws both. These are the marks on its elements:
//
// - the page has the class "dragging" while a card is in the hand, and "dropped"
//   from then on until the mouse moves
// - data-group has the ID of the section that an element is
// - data-spot has the spotOf() of the card that an element shows

export type Lifted = {
    card: DeckCard;
    from: string;
    height: number;
    // the section where the card was let go, while it settles into its place
    landed: string | null;
    width: number;
};

export const spotOf = (group: string, card: DeckCard) => {
    return `${group} ${card.name}`;
};

// the parts of a card that do something else when they are pressed
const CONTROLS = 'input, .icon-button, .flip';
// how far the mouse moves before a press is not a click anymore
const SLACK = 5;
// a finger has to rest on a card first, because moving it scrolls the page
const HOLD_MS = 350;
const SETTLE_MS = 180;

const scrollerAt = (under: Element | null) => {
    for (let one = under; one !== null; one = one.parentElement) {
        if (
            one.scrollHeight > one.clientHeight &&
            /auto|scroll/.test(getComputedStyle(one).overflowY)
        ) {
            const { bottom, top } = one.getBoundingClientRect();
            return { bottom, one, top };
        }
    }
    // the whole page scrolls under its headers
    return {
        bottom: window.innerHeight,
        one: document.documentElement,
        top: 100,
    };
};

export const useCardDrag = (
    onMove: (card: DeckCard, from: string, to: string) => void,
) => {
    const [lifted, setLifted] = useState<Lifted | null>(null);
    const [over, setOver] = useState<string | null>(null);
    const moving: RefObject<HTMLDivElement | null> = useRef(null);
    const letGo = useRef<(() => void) | null>(null);
    const holding = useRef(false);

    useEffect(() => {
        // keeps a finger that holds a card from scrolling the page. This has to
        // be in place before the finger touches the screen
        const hold = (event: Event) => {
            if (holding.current && event.cancelable) {
                event.preventDefault();
            }
        };
        document.addEventListener('touchmove', hold, { passive: false });
        document.addEventListener('contextmenu', hold);
        return () => {
            document.removeEventListener('touchmove', hold);
            document.removeEventListener('contextmenu', hold);
            letGo.current?.();
        };
    }, []);

    // the card glides from where it was let go into its place
    useLayoutEffect(() => {
        const element = moving.current;
        if (lifted === null || lifted.landed === null || element === null) {
            return;
        }
        const wanted = spotOf(lifted.landed, lifted.card);
        const spot = [
            ...document.querySelectorAll<HTMLElement>('[data-spot]'),
        ].find((one) => {
            return one.dataset.spot === wanted && !element.contains(one);
        });
        const place = spot?.getBoundingClientRect();
        const { bottom, top } = scrollerAt(spot ?? null);
        const seen =
            place !== undefined && place.bottom > top && place.top < bottom;
        const settling = element.animate(
            seen
                ? {
                      transform: `translate(${place.left}px, ${place.top}px)`,
                      width: `${place.width}px`,
                  }
                : { opacity: 0 },
            {
                duration: matchMedia('(prefers-reduced-motion: reduce)').matches
                    ? 0
                    : SETTLE_MS,
                easing: 'ease-out',
                fill: 'forwards',
            },
        );
        settling.onfinish = () => {
            setLifted(null);
        };
        return () => {
            settling.cancel();
        };
    }, [lifted]);

    const press = (event: Press<HTMLElement>, card: DeckCard, from: string) => {
        const element = event.currentTarget;
        const pressed = event.target as Element;
        if (
            event.button !== 0 ||
            letGo.current !== null ||
            // a popup that belongs to the card can be anywhere on the page
            !element.contains(pressed) ||
            pressed.closest(CONTROLS) !== null
        ) {
            return;
        }
        const { pointerId, pointerType } = event;
        const touch = pointerType === 'touch';
        const start = { x: event.clientX, y: event.clientY };
        const page = document.documentElement;
        let at = start;
        let grab = { x: 0, y: 0 };
        let dragging = false;
        let target: string | null = null;
        let frame = 0;
        let before = 0;
        let timer = 0;

        const follow = (now: number) => {
            const under = document.elementFromPoint(at.x, at.y);
            const { bottom, one, top } = scrollerAt(under);
            one.scrollTop +=
                (scrollSpeed(at.y, { bottom, top }) *
                    Math.min(now - before, 50)) /
                1000;
            before = now;
            const found =
                under
                    ?.closest<HTMLElement>('[data-group]')
                    ?.dataset.group?.toString() ?? null;
            if (found !== target) {
                target = found;
                setOver(found);
            }
            if (moving.current !== null) {
                moving.current.style.transform = `translate(${at.x - grab.x}px, ${at.y - grab.y}px)`;
            }
            frame = requestAnimationFrame(follow);
        };
        const lift = () => {
            const { height, left, top, width } =
                element.getBoundingClientRect();
            grab = { x: start.x - left, y: start.y - top };
            dragging = true;
            holding.current = touch;
            page.classList.add('dragging');
            setLifted({ card, from, height, landed: null, width });
            before = performance.now();
            frame = requestAnimationFrame(follow);
        };
        const move = (moved: PointerEvent) => {
            if (moved.pointerId !== pointerId) {
                return;
            }
            at = { x: moved.clientX, y: moved.clientY };
            if (
                !dragging &&
                Math.hypot(at.x - start.x, at.y - start.y) > SLACK
            ) {
                if (touch) {
                    finish(null);
                } else {
                    lift();
                }
            }
        };
        const finish = (to: string | null) => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', drop);
            window.removeEventListener('pointercancel', cancel);
            window.removeEventListener('blur', cancel);
            window.removeEventListener('keydown', escape, true);
            clearTimeout(timer);
            cancelAnimationFrame(frame);
            letGo.current = null;
            holding.current = false;
            if (!dragging) {
                return;
            }
            // the page changed under the mouse, which is not the same as pointing
            // at something
            page.classList.replace('dragging', 'dropped');
            const wake = (moved: PointerEvent) => {
                if (
                    Math.hypot(moved.clientX - at.x, moved.clientY - at.y) >
                    SLACK
                ) {
                    page.classList.remove('dropped');
                    window.removeEventListener('pointermove', wake, true);
                }
            };
            window.addEventListener('pointermove', wake, true);
            // letting go of a card is not a click on it
            const ignore = (click: Event) => {
                click.preventDefault();
                click.stopPropagation();
            };
            window.addEventListener('click', ignore, true);
            setTimeout(() => {
                window.removeEventListener('click', ignore, true);
            });
            const landed = to ?? from;
            if (landed !== from) {
                onMove(card, from, landed);
            }
            setOver(null);
            setLifted((current) => {
                return current === null ? null : { ...current, landed };
            });
        };
        const drop = (released: PointerEvent) => {
            if (released.pointerId === pointerId) {
                finish(target);
            }
        };
        const cancel = () => {
            finish(null);
        };
        const escape = (key: KeyboardEvent) => {
            if (key.key === 'Escape' && dragging) {
                key.stopPropagation();
                finish(null);
            }
        };
        letGo.current = cancel;
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', drop);
        window.addEventListener('pointercancel', cancel);
        window.addEventListener('blur', cancel);
        window.addEventListener('keydown', escape, true);
        if (touch) {
            timer = window.setTimeout(lift, HOLD_MS);
        }
    };

    return { lifted, moving, over, press };
};
