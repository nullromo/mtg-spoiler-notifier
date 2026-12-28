import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Card } from '../../shared/types.ts';
import { api } from '../api.ts';
import { CardImage } from './card.tsx';

const GAP = 18;
const MARGIN = 8;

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

// Shows a picture beside the mouse while it is over anything on the page that
// has the name of a card in a data-card attribute
export const CardPopup = ({ cards }: { cards: Record<string, Card> }) => {
    const [name, setName] = useState<string | null>(null);
    // cards that are not part of the deck, such as ones in its primer
    const [others, setOthers] = useState<Record<string, Card>>({});
    const popup = useRef<HTMLDivElement>(null);
    const mouse = useRef({ x: 0, y: 0 });
    const card = name === null ? undefined : (cards[name] ?? others[name]);
    const missing = card === undefined ? name : null;

    useLayoutEffect(() => {
        place(popup.current, mouse.current);
    }, [card]);

    useEffect(() => {
        const follow = (event: PointerEvent) => {
            mouse.current = { x: event.clientX, y: event.clientY };
            const over =
                event.pointerType === 'mouse' && event.target instanceof Element
                    ? event.target.closest('[data-card]')
                    : null;
            setName(over?.getAttribute('data-card') ?? null);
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
            {faces.map((front, index) => {
                return (
                    <CardImage
                        card={{ ...card, back: null, front }}
                        key={`${card.name} ${index}`}
                        size='display'
                    />
                );
            })}
        </div>
    );
};
