import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Card } from '../../shared/types.ts';
import { api } from '../api.ts';
import { CardFace } from './card.tsx';
import { findKnown } from './knownCards.ts';

const GAP = 18;
const MARGIN = 8;
// a picture on the page that is at least this wide can be read where it is
const READABLE = 300;

// Puts the popup beside the mouse, and moves it as far as it takes to fit in the
// window
const place = (popup: HTMLElement | null, mouse: { x: number; y: number }) => {
    if (popup === null) {
        return;
    }
    const width = popup.offsetWidth;
    const right = mouse.x + GAP;
    const left =
        right + width + MARGIN <= window.innerWidth
            ? right
            : Math.max(mouse.x - GAP - width, MARGIN);
    const lowest = window.innerHeight - popup.offsetHeight - MARGIN;
    const top = Math.max(Math.min(mouse.y - GAP, lowest), MARGIN);
    popup.style.transform = `translate(${left}px, ${top}px)`;
};

// Where the popup starts. In a list of search results that is to the right of
// every name, so that all of them can still be read
const startOf = (event: PointerEvent) => {
    const list =
        event.target instanceof Element
            ? event.target.closest('[role="listbox"]')
            : null;
    const names = [...(list?.querySelectorAll('.found-name') ?? [])];
    return Math.max(
        event.clientX,
        ...names.map((name) => {
            return name.getBoundingClientRect().right;
        }),
    );
};

const nameUnder = (event: PointerEvent) => {
    if (
        event.pointerType !== 'mouse' ||
        !(event.target instanceof Element) ||
        // a card that is being dragged is what the mouse is for
        document.documentElement.matches('.dragging, .dropped')
    ) {
        return null;
    }
    const over = event.target.closest('[data-card]');
    return over === null ||
        (over.matches('.card-image') && over.clientWidth >= READABLE)
        ? null
        : over.getAttribute('data-card');
};

// Shows a large picture beside the mouse while it is over anything that has the
// name of a card in a data-card attribute, on any page
export const CardPopup = () => {
    const [name, setName] = useState<string | null>(null);
    // cards that no page has shown, such as ones in a primer
    const [others, setOthers] = useState<Record<string, Card>>({});
    const popup = useRef<HTMLDivElement>(null);
    const mouse = useRef({ x: 0, y: 0 });
    const card = name === null ? undefined : (findKnown(name) ?? others[name]);
    const missing = card === undefined ? name : null;

    useLayoutEffect(() => {
        place(popup.current, mouse.current);
    }, [card]);

    useEffect(() => {
        const follow = (event: PointerEvent) => {
            mouse.current = { x: startOf(event), y: event.clientY };
            setName(nameUnder(event));
            place(popup.current, mouse.current);
        };
        const hide = () => {
            setName(null);
        };
        const page = document.documentElement;
        // scrolling moves the page under the mouse without moving the mouse
        page.addEventListener('pointerover', follow);
        page.addEventListener('pointermove', follow);
        page.addEventListener('pointerleave', hide);
        page.addEventListener('dragstart', hide);
        return () => {
            page.removeEventListener('pointerover', follow);
            page.removeEventListener('pointermove', follow);
            page.removeEventListener('pointerleave', hide);
            page.removeEventListener('dragstart', hide);
        };
    }, []);

    useEffect(() => {
        if (missing === null) {
            return;
        }
        api<Card>('GET', `/cards/named?name=${encodeURIComponent(missing)}`)
            .then((found) => {
                setOthers((current) => {
                    return { ...current, [missing]: found };
                });
            })
            .catch(() => {
                // there is nothing to show for a name that is not a card
            });
    }, [missing]);

    if (card === undefined) {
        return null;
    }
    const faces = [card.front, card.back].filter((image, index) => {
        return index === 0 || image !== null;
    });
    return (
        <div aria-hidden className='card-popup' ref={popup}>
            {faces.map((image, index) => {
                return (
                    <span className='card-image' key={`${card.name} ${index}`}>
                        <CardFace card={card} image={image} size='display' />
                    </span>
                );
            })}
        </div>
    );
};
