import type {
    CSSProperties,
    HTMLAttributes,
    PointerEvent,
    ReactNode,
} from 'react';
import { useEffect, useRef, useState } from 'react';
import { Link, useBlocker, useNavigate, useParams } from 'react-router';
import { deckChanges, deckNames, deckSize } from '../../shared/decks.ts';
import { FORMATS } from '../../shared/formats.ts';
import { formatDeckText } from '../../shared/deckText.ts';
import type {
    Card,
    Deck,
    DeckCard,
    DeckContent,
    Section,
} from '../../shared/types.ts';
import { APIError, api, messageOf } from '../api.ts';
import type { Loaded } from '../hooks.ts';
import { useLoad, useSession, useTitle } from '../hooks.ts';
import { Badge } from '../parts/Badge.tsx';
import { CardImage, Miniature } from '../parts/card.tsx';
import type { Lifted } from '../parts/cardDrag.ts';
import { spotOf, useCardDrag } from '../parts/cardDrag.ts';
import { CardSearch } from '../parts/CardSearch.tsx';
import { cardWidth, findCardSize, keepCardSize } from '../parts/cardSize.ts';
import { ColorPicker, Cost, Identity } from '../parts/colors.tsx';
import { findView } from '../parts/deckListView.ts';
import { ErrorText, Loading } from '../parts/feedback.tsx';
import { FormatPicker } from '../parts/FormatPicker.tsx';
import { DownIcon, MoveIcon, PencilIcon } from '../parts/icons.tsx';
import { know } from '../parts/knownCards.ts';
import { sorted } from '../parts/deckOrder.ts';
import { NotesBox, NotesText } from '../parts/Notes.tsx';
import { PasteNames } from '../parts/PasteNames.tsx';
import { PicturePicker } from '../parts/PicturePicker.tsx';
import { Popover } from '../parts/Popover.tsx';
import { Primer } from '../parts/Primer.tsx';
import { Quantity } from '../parts/Quantity.tsx';
import { QuantityBox } from '../parts/QuantityBox.tsx';
import { findWarnings } from '../parts/cardWarnings.ts';
import { Warnings } from '../parts/Warnings.tsx';
import { scrollTo } from '../scrolling.ts';
import type { Draft } from './draft.ts';
import {
    CANDIDATES,
    COMMANDER,
    REMOVE,
    addCards,
    addSection,
    candidateChanges,
    findDraft,
    isChanged,
    keepDraft,
    moveCard,
    moveSection,
    setPictures,
    setQuantity,
    startDraft,
} from './draft.ts';

type View = 'images' | 'list' | 'primer';

const VIEWS: Array<{ id: View; name: string }> = [
    { id: 'list', name: 'List' },
    { id: 'images', name: 'Images' },
    { id: 'primer', name: 'Primer' },
];

// Narrow screens show one of these at a time
type Side = 'deck' | 'ideas';

type Group = {
    cards: DeckCard[];
    empty: string;
    id: string;
    inDeck: boolean;
    name: string;
};

const groupsToShow = (content: DeckContent, candidates: string[]): Group[] => {
    return [
        {
            cards: candidates.map((name) => {
                return { name, quantity: 1 };
            }),
            empty: 'No candidates',
            id: CANDIDATES,
            inDeck: false,
            name: 'Candidates',
        },
        {
            cards: content.commander,
            empty: 'No commander',
            id: COMMANDER,
            inDeck: true,
            name: 'Commander',
        },
        ...content.sections.map((section) => {
            return { ...section, empty: 'No cards' };
        }),
    ];
};

const isFixed = (group: Group) => {
    return group.id === CANDIDATES || group.id === COMMANDER;
};

const countCards = (cards: DeckCard[]) => {
    return cards.reduce((total, card) => {
        return total + card.quantity;
    }, 0);
};

// The sections to choose from, for putting a card in one of them
const GroupChoices = ({
    children,
    groups,
    onPick,
}: {
    children?: ReactNode;
    groups: Group[];
    onPick: (id: string) => void;
}) => {
    const choices = (listed: Group[]) => {
        return listed.map((group) => {
            return (
                <button
                    className='choice'
                    key={group.id}
                    onClick={() => {
                        onPick(group.id);
                    }}
                    type='button'
                >
                    {group.name}
                </button>
            );
        });
    };
    const outside = groups.filter((group) => {
        return !group.inDeck && !isFixed(group);
    });
    return (
        <div
            className='choices'
            onKeyDown={(event) => {
                const step =
                    event.key === 'ArrowDown'
                        ? 1
                        : event.key === 'ArrowUp'
                          ? -1
                          : 0;
                if (step === 0) {
                    return;
                }
                event.preventDefault();
                const all = [...event.currentTarget.querySelectorAll('button')];
                const at = all.findIndex((choice) => {
                    return choice === document.activeElement;
                });
                all.at((at + step) % all.length)?.focus();
            }}
        >
            {choices(
                groups.filter((group) => {
                    return !outside.includes(group);
                }),
            )}
            {outside.length > 0 && (
                <>
                    <p>Not in the deck</p>
                    {choices(outside)}
                </>
            )}
            {children}
        </div>
    );
};

const confirmDiscard = () => {
    return window.confirm('Discard your changes?');
};

const plural = (count: number) => {
    return count === 1 ? '1 card' : `${count} cards`;
};

// The list of decks that somebody came from, or else the one the deck is in
const listPath = (deck: Deck) => {
    const profile = `/users/${deck.owner}`;
    const kept = findView()?.path;
    if (kept === profile) {
        return profile;
    }
    return deck.mine ? '/decks' : profile;
};

// The picture of one card, as large as the window allows
const Zoom = ({ card, onClose }: { card: Card; onClose: () => void }) => {
    const dialog = useRef<HTMLDialogElement>(null);
    useEffect(() => {
        dialog.current?.showModal();
    }, []);
    return (
        <dialog
            aria-label={card.name}
            className='zoom'
            onClick={onClose}
            onClose={onClose}
            ref={dialog}
        >
            <CardImage card={card} size='display' />
        </dialog>
    );
};

const Editor = ({ load }: { load: Loaded<Deck> & { data: Deck } }) => {
    const deck = load.data;
    useTitle(deck.content.name);
    const navigate = useNavigate();
    const session = useSession();
    const [draft, setDraft] = useState<Draft | null>(() => {
        const found = deck.mine ? findDraft(deck.id, deck.content) : null;
        return found !== null && isChanged(found, deck) ? found : null;
    });
    const [view, setView] = useState<View>('list');
    const [side, setSide] = useState<Side>('deck');
    const [cardSize, setCardSize] = useState(findCardSize);
    const [zoomed, setZoomed] = useState<Card | null>(null);
    const [chosenTarget, setTarget] = useState(CANDIDATES);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    // the version on the server, when it is newer than the one being edited
    const [newer, setNewer] = useState<number | null>(null);
    const [copied, setCopied] = useState(false);
    const sides = useRef<HTMLDivElement>(null);
    const body = useRef<HTMLDivElement>(null);
    // which one of the small windows is open
    const [popover, setPopover] = useState<string | null>(null);

    const changed = draft !== null && isChanged(draft, deck);
    useEffect(() => {
        if (deck.mine) {
            keepDraft(deck.id, changed ? draft : null);
        }
    }, [changed, deck.id, deck.mine, draft]);

    useEffect(() => {
        know({ ...deck.cards, ...draft?.cards });
    }, [deck.cards, draft?.cards]);

    const editing = draft !== null;
    const cards = { ...deck.cards, ...draft?.cards };
    const content = draft?.content ?? sorted(deck.content, cards);
    const cardsCalled = (names: string[]) => {
        return names.flatMap((name) => {
            return cards[name] ?? [];
        });
    };
    const candidates = draft?.candidates ?? deck.candidates;
    const groups = groupsToShow(content, candidates);
    const changes = deckChanges(deck.content, content);
    const size = plural(deckSize(content));
    const { forCandidate, forCard } = findWarnings(content, cards);
    const warningsOf = (group: Group, card: DeckCard) => {
        return group.id === CANDIDATES
            ? forCandidate(card)
            : forCard(group.id, card);
    };
    // the section that new cards go to can be deleted in the meantime
    const { id: target, name: targetName } = groups.find((group) => {
        return group.id === chosenTarget;
    }) ?? { id: CANDIDATES, name: 'Candidates' };

    const change = (fn: (draft: Draft) => Draft) => {
        setDraft((current) => {
            return current === null ? null : fn(current);
        });
    };
    const changeContent = (changed: Partial<DeckContent>) => {
        change((current) => {
            return { ...current, content: { ...current.content, ...changed } };
        });
    };
    const changeSections = (
        fn: (sections: DeckContent['sections']) => DeckContent['sections'],
    ) => {
        change((current) => {
            return {
                ...current,
                content: {
                    ...current.content,
                    sections: fn(current.content.sections),
                },
            };
        });
    };
    const changeSection = (id: string, changed: Partial<Section>) => {
        changeSections((sections) => {
            return sections.map((section) => {
                return section.id === id ? { ...section, ...changed } : section;
            });
        });
    };
    const stopEditing = () => {
        setDraft(null);
        setPopover(null);
        setError(null);
        setNewer(null);
    };

    // going to another page ends the editing
    const leaving = useBlocker(({ currentLocation, nextLocation }) => {
        return changed && currentLocation.pathname !== nextLocation.pathname;
    });
    useEffect(() => {
        if (leaving.state !== 'blocked') {
            return;
        }
        if (confirmDiscard()) {
            keepDraft(deck.id, null);
            // after the browser has undone its step back, if that was the way out
            setTimeout(leaving.proceed, 0);
        } else {
            leaving.reset();
        }
    }, [deck.id, leaving]);

    const save = async (version: number) => {
        if (draft === null) {
            return;
        }
        setBusy(true);
        setError(null);
        try {
            load.set(
                await api<Deck>('PUT', `/decks/${deck.id}`, {
                    ...candidateChanges(draft),
                    content: draft.content,
                    startedFrom: draft.version,
                    version,
                }),
            );
            stopEditing();
        } catch (caught) {
            setError(messageOf(caught));
            setNewer(
                caught instanceof APIError && caught.status === 409
                    ? Number(caught.data.version)
                    : null,
            );
        } finally {
            setBusy(false);
        }
    };

    const cancel = () => {
        if (!changed || confirmDiscard()) {
            stopEditing();
            void load.reload();
        }
    };

    const remove = async () => {
        if (
            !window.confirm(
                `Delete ${deck.content.name} and its history? This cannot be undone.`,
            )
        ) {
            return;
        }
        try {
            await api('DELETE', `/decks/${deck.id}`);
            stopEditing();
            await session.refresh();
            await navigate('/decks');
        } catch (caught) {
            setError(messageOf(caught));
        }
    };

    const exportText = async () => {
        try {
            await navigator.clipboard.writeText(
                formatDeckText(content, candidates),
            );
            setCopied(true);
            setTimeout(() => {
                setCopied(false);
            }, 2000);
        } catch {
            setError('The browser did not allow copying.');
        }
    };

    const popoverProps = (id: string) => {
        return {
            onToggle: (open: boolean) => {
                setPopover(open ? id : null);
            },
            open: popover === id,
        };
    };

    const move = (card: DeckCard, from: string, to: string) => {
        change((current) => {
            return moveCard(current, card, from, to);
        });
    };
    const { lifted, moving, over, press } = useCardDrag(move);
    // the empty place that belongs to the card being dragged
    const isAway = (group: Group, card: DeckCard) => {
        return (
            lifted?.card.name === card.name &&
            (lifted.landed ?? lifted.from) === group.id
        );
    };
    const dragProps = (group: Group, card: DeckCard) => {
        return editing
            ? {
                  className: isAway(group, card) ? 'movable away' : 'movable',
                  'data-spot': spotOf(group.id, card),
                  onPointerDown: (event: PointerEvent<HTMLElement>) => {
                      press(event, card, group.id);
                  },
              }
            : {};
    };

    const heading = (group: Group) => {
        const count = countCards(group.cards);
        if (!editing || isFixed(group)) {
            return (
                <header className='group-head'>
                    <h2>{group.name}</h2>
                    {count > 0 && <span>{count}</span>}
                    {editing && group.id === CANDIDATES && (
                        <PasteNames
                            onAdd={(added) => {
                                change((current) => {
                                    return addCards(current, CANDIDATES, added);
                                });
                            }}
                        />
                    )}
                </header>
            );
        }
        const sameSide = content.sections.filter((section) => {
            return section.inDeck === group.inDeck;
        });
        const step = (by: -1 | 1, name: string) => {
            return (
                <button
                    className='outline'
                    disabled={sameSide.at(by === 1 ? -1 : 0)?.id === group.id}
                    onClick={() => {
                        change((current) => {
                            return moveSection(current, group.id, by);
                        });
                    }}
                    type='button'
                >
                    {name}
                </button>
            );
        };
        return (
            <header className='group-head'>
                <h2>{group.name}</h2>
                <span>{count}</span>
                <Popover
                    button={<PencilIcon />}
                    className='icon-button'
                    label={`Edit the section ${group.name}`}
                    {...popoverProps(`section ${group.id}`)}
                >
                    <form
                        className='settings'
                        onSubmit={(event) => {
                            event.preventDefault();
                            setPopover(null);
                        }}
                    >
                        <label className='field'>
                            <span>Section name</span>
                            <input
                                maxLength={100}
                                onChange={(event) => {
                                    changeSection(group.id, {
                                        name: event.target.value,
                                    });
                                }}
                                value={group.name}
                            />
                        </label>
                        <label className='in-deck'>
                            <input
                                checked={group.inDeck}
                                onChange={(event) => {
                                    changeSection(group.id, {
                                        inDeck: event.target.checked,
                                    });
                                }}
                                type='checkbox'
                            />
                            In the deck
                        </label>
                        <div className='settings-row'>
                            {step(-1, 'Move up')}
                            {step(1, 'Move down')}
                        </div>
                        <button
                            className='danger'
                            disabled={count > 0}
                            onClick={() => {
                                setPopover(null);
                                changeSections((sections) => {
                                    return sections.filter((section) => {
                                        return section.id !== group.id;
                                    });
                                });
                            }}
                            title={
                                count > 0
                                    ? 'Only empty sections can be deleted'
                                    : undefined
                            }
                            type='button'
                        >
                            Delete section
                        </button>
                    </form>
                </Popover>
            </header>
        );
    };

    const quantityBox = (group: Group, card: DeckCard) => {
        return group.id === CANDIDATES ? null : (
            <QuantityBox
                label={`Quantity of ${card.name}`}
                onChange={(quantity) => {
                    change((current) => {
                        return setQuantity(
                            current,
                            group.id,
                            card.name,
                            quantity,
                        );
                    });
                }}
                quantity={card.quantity}
            />
        );
    };

    const moveButton = (group: Group, card: DeckCard) => {
        const moveTo = (to: string) => {
            setPopover(null);
            move(card, group.id, to);
        };
        return (
            <Popover
                button={<MoveIcon />}
                className='icon-button'
                label={`Move ${card.name}`}
                {...popoverProps(`move ${spotOf(group.id, card)}`)}
            >
                <GroupChoices
                    groups={groups.filter((other) => {
                        return other.id !== group.id;
                    })}
                    onPick={moveTo}
                >
                    <hr />
                    <button
                        className='choice remove'
                        onClick={() => {
                            moveTo(REMOVE);
                        }}
                        type='button'
                    >
                        Remove
                    </button>
                </GroupChoices>
            </Popover>
        );
    };

    const row = (
        group: Group,
        card: DeckCard,
        props: HTMLAttributes<HTMLLIElement> = {},
    ) => {
        const details: Card | undefined = cards[card.name];
        return (
            <li key={card.name} {...props}>
                {editing ? (
                    quantityBox(group, card)
                ) : (
                    <Quantity quantity={card.quantity} section={group.cards} />
                )}
                <button
                    className='card-name'
                    data-card={card.name}
                    onClick={() => {
                        setZoomed(details ?? null);
                    }}
                    type='button'
                >
                    <Miniature card={details} />
                    <span>
                        {card.name}
                        <Warnings warnings={warningsOf(group, card)} />
                        {details?.gone === true && (
                            <span className='chip chip-banned'>
                                No longer on Scryfall
                            </span>
                        )}
                    </span>
                </button>
                <Cost cost={details?.cost ?? ''} />
                {editing && moveButton(group, card)}
            </li>
        );
    };

    const picture = (
        group: Group,
        card: DeckCard,
        props: HTMLAttributes<HTMLLIElement> = {},
    ) => {
        const details = cards[card.name];
        return (
            <li key={card.name} {...props}>
                {details === undefined ? (
                    <span>{card.name}</span>
                ) : (
                    <CardImage
                        card={details}
                        onOpen={() => {
                            setZoomed(details);
                        }}
                        size='grid'
                    />
                )}
                <span className='picture-marks'>
                    {card.quantity > 1 && (
                        <span className='many'>{card.quantity}</span>
                    )}
                    <Warnings warnings={warningsOf(group, card)} />
                </span>
                {editing && (
                    <span className='picture-tools'>
                        {quantityBox(group, card)}
                        {moveButton(group, card)}
                    </span>
                )}
            </li>
        );
    };

    const cardInHand = ({ card, from }: Lifted) => {
        const group = groups.find(({ id }) => {
            return id === from;
        });
        if (group === undefined) {
            return null;
        }
        return view === 'list' ? (
            <ul className='rows'>{row(group, card)}</ul>
        ) : (
            <ul>{picture(group, card)}</ul>
        );
    };

    const notes = editing ? (
        <section className='notes'>
            <h2>Notes</h2>
            <NotesBox
                onChange={(text) => {
                    changeContent({ notes: text });
                }}
                text={content.notes}
            />
        </section>
    ) : content.notes.trim() === '' ? null : (
        <section className='notes'>
            <h2>Notes</h2>
            <NotesText text={content.notes} />
        </section>
    );

    const groupSection = (group: Group) => {
        return (
            <section
                aria-label={group.name}
                className={[
                    'group',
                    group.id === CANDIDATES ? 'candidates' : '',
                    over === group.id && lifted?.from !== group.id
                        ? 'over'
                        : '',
                ].join(' ')}
                data-group={group.id}
                key={group.id}
            >
                {heading(group)}
                {group.cards.length === 0 ? (
                    <p className='group-empty'>{group.empty}</p>
                ) : (
                    <ul className={view === 'list' ? 'rows' : 'pictures'}>
                        {group.cards.map((card) => {
                            const props = dragProps(group, card);
                            return view === 'list'
                                ? row(group, card, props)
                                : picture(group, card, props);
                        })}
                    </ul>
                )}
            </section>
        );
    };
    const newSection = (inDeck: boolean) => {
        return editing ? (
            <button
                aria-label={
                    inDeck
                        ? 'New section in the deck'
                        : 'New section not in the deck'
                }
                className='outline new-section'
                onClick={() => {
                    const next = addSection(draft, inDeck);
                    setDraft(next);
                    setPopover(
                        `section ${next.content.sections.at(-1)?.id ?? ''}`,
                    );
                }}
                type='button'
            >
                New section
            </button>
        ) : null;
    };
    // an empty part matters only while there is something to put in it
    const visible = groups.filter((group) => {
        return editing || group.cards.length > 0;
    });
    const outside = visible.filter((group) => {
        return !group.inDeck && !isFixed(group);
    });
    const flow = (listed: Group[]) => {
        return (
            <div className={view === 'list' ? 'flow flow-list' : 'flow'}>
                {listed.map(groupSection)}
            </div>
        );
    };
    const sideButton = (id: Side, name: string, count: number) => {
        return (
            <button
                aria-pressed={side === id}
                onClick={() => {
                    setSide(id);
                    // each side is read from its start
                    const covered =
                        (sides.current?.getBoundingClientRect().bottom ?? 0) -
                        (body.current?.getBoundingClientRect().top ?? 0);
                    if (covered > 0) {
                        body.current?.scrollIntoView();
                    }
                }}
                type='button'
            >
                {name} <Badge count={count} />
            </button>
        );
    };
    const groupSections = (
        <>
            {flow(
                visible.filter((group) => {
                    return group.inDeck;
                }),
            )}
            {newSection(true)}
            {(editing || outside.length > 0) && (
                <section aria-label='Not in the deck' className='outside'>
                    <header className='outside-head'>
                        <h2>Not in the deck</h2>
                        <span>
                            {plural(
                                outside.reduce((total, group) => {
                                    return total + countCards(group.cards);
                                }, 0),
                            )}
                        </span>
                    </header>
                    {flow(outside)}
                    {newSection(false)}
                </section>
            )}
        </>
    );

    return (
        // nothing can be changed during a save, because saving ends the editing
        // and a change made in the meantime would be lost
        <main className='page deck' inert={busy}>
            <div className='deck-head'>
                <div className='deck-title'>
                    <Link
                        className='back'
                        state={{ back: true }}
                        to={listPath(deck)}
                    >
                        {'\u2190'} Decks
                    </Link>
                    <h1>{content.name}</h1>
                    {editing && (
                        <Popover
                            button={<PencilIcon />}
                            className='icon-button'
                            label='Edit the deck'
                            {...popoverProps('deck')}
                        >
                            <form
                                className='settings'
                                onSubmit={(event) => {
                                    event.preventDefault();
                                    setPopover(null);
                                }}
                            >
                                <label className='field'>
                                    <span>Deck name</span>
                                    <input
                                        maxLength={100}
                                        onChange={(event) => {
                                            changeContent({
                                                name: event.target.value,
                                            });
                                        }}
                                        value={content.name}
                                    />
                                </label>
                                <div className='field'>
                                    <span>Color identity</span>
                                    <ColorPicker
                                        colors={content.colors}
                                        label='Color identity'
                                        onChange={(colors) => {
                                            changeContent({ colors });
                                        }}
                                    />
                                </div>
                                <FormatPicker
                                    format={content.format}
                                    onChange={(format) => {
                                        changeContent({ format });
                                    }}
                                />
                                <PicturePicker
                                    commanders={cardsCalled(
                                        content.commander.map((card) => {
                                            return card.name;
                                        }),
                                    )}
                                    onChange={(picked) => {
                                        change((current) => {
                                            return setPictures(current, picked);
                                        });
                                    }}
                                    picked={cardsCalled(content.pictures)}
                                />
                                <hr />
                                <button
                                    className='danger'
                                    onClick={() => {
                                        void remove();
                                    }}
                                    type='button'
                                >
                                    Delete deck
                                </button>
                            </form>
                        </Popover>
                    )}
                    <div className='deck-facts muted'>
                        <Identity colors={content.colors} />
                        {content.format !== null && (
                            <span>{FORMATS[content.format]}</span>
                        )}
                        <span>
                            {size}
                            {changes.added + changes.cut > 0 &&
                                `, ${changes.added} added, ${changes.cut} cut`}
                        </span>
                        {!editing && (
                            <Link to={`/users/${deck.owner}`}>
                                {deck.owner}
                            </Link>
                        )}
                    </div>
                </div>
                {!editing && (
                    <div className='deck-extras'>
                        <button
                            className='quiet'
                            onClick={() => {
                                void exportText();
                            }}
                            type='button'
                        >
                            {copied ? 'Copied' : 'Export text'}
                        </button>
                        {deck.mine && (
                            <Link
                                className='quiet'
                                to={`/decks/${deck.id}/history`}
                            >
                                History
                            </Link>
                        )}
                    </div>
                )}
                <div className='deck-tools'>
                    {view === 'images' && (
                        <label className='card-size'>
                            <span>Size</span>
                            <input
                                aria-label='Size of the cards'
                                max={100}
                                min={0}
                                onChange={(event) => {
                                    const place = Number(event.target.value);
                                    setCardSize(place);
                                    keepCardSize(place);
                                }}
                                type='range'
                                value={cardSize}
                            />
                        </label>
                    )}
                    <div
                        aria-label='Show the deck as'
                        className='views'
                        role='group'
                    >
                        {VIEWS.map((option) => {
                            return (
                                <button
                                    aria-pressed={view === option.id}
                                    key={option.id}
                                    onClick={() => {
                                        setView(option.id);
                                        scrollTo(0);
                                    }}
                                    type='button'
                                >
                                    {option.name}
                                </button>
                            );
                        })}
                    </div>
                    {editing ? (
                        <div className='deck-buttons'>
                            <button
                                className='cancel'
                                disabled={busy}
                                onClick={cancel}
                                type='button'
                            >
                                Cancel
                            </button>
                            <button
                                className='primary'
                                disabled={busy}
                                onClick={() => {
                                    void save(draft.version);
                                }}
                                type='button'
                            >
                                Save
                            </button>
                        </div>
                    ) : (
                        deck.mine && (
                            <div className='deck-buttons'>
                                <button
                                    className='primary'
                                    onClick={() => {
                                        setDraft(startDraft(deck));
                                    }}
                                    type='button'
                                >
                                    Edit
                                </button>
                            </div>
                        )
                    )}
                </div>
                {error !== null && (
                    <div className='deck-error'>
                        <ErrorText>{error}</ErrorText>
                        {newer !== null && (
                            <>
                                <p>
                                    You can save yours as the newest version.
                                    The other one stays in the history.
                                </p>
                                <button
                                    className='outline'
                                    disabled={busy}
                                    onClick={() => {
                                        void save(newer);
                                    }}
                                    type='button'
                                >
                                    Save mine
                                </button>
                            </>
                        )}
                    </div>
                )}
                {editing && view !== 'primer' && (
                    <div className='add-card'>
                        <Popover
                            button={
                                <>
                                    <span>{targetName}</span>
                                    <DownIcon />
                                </>
                            }
                            className='outline'
                            label={`Add cards to ${targetName}`}
                            {...popoverProps('target')}
                        >
                            <GroupChoices
                                groups={groups}
                                onPick={(id) => {
                                    setPopover(null);
                                    setTarget(id);
                                }}
                            />
                        </Popover>
                        <CardSearch
                            format={content.format}
                            label='Add a card'
                            onPick={(card) => {
                                change((current) => {
                                    return addCards(current, target, [card]);
                                });
                            }}
                            present={
                                new Set([...deckNames(content), ...candidates])
                            }
                        />
                    </div>
                )}
            </div>
            {view === 'primer' ? (
                <div className='pane'>
                    <div className='primer'>
                        {editing && (
                            <>
                                <textarea
                                    aria-label='Primer in Markdown'
                                    onChange={(event) => {
                                        changeContent({
                                            primer: event.target.value,
                                        });
                                    }}
                                    placeholder='Write a primer in Markdown, with links like [[Sol Ring]]'
                                    value={content.primer}
                                />
                                <h2 className='rule'>Preview</h2>
                            </>
                        )}
                        {content.primer.trim() === '' ? (
                            <p className='muted'>No primer yet</p>
                        ) : (
                            <Primer text={content.primer} />
                        )}
                    </div>
                </div>
            ) : (
                <>
                    <div
                        aria-label='Part of the deck to show'
                        className='sides tabs'
                        ref={sides}
                        role='group'
                    >
                        {sideButton('deck', 'Deck', deckSize(content))}
                        {sideButton(
                            'ideas',
                            'Notes and candidates',
                            candidates.length,
                        )}
                    </div>
                    <div
                        className='deck-body'
                        data-side={side}
                        ref={body}
                        style={
                            {
                                '--card-size': `${cardWidth(cardSize)}px`,
                            } as CSSProperties
                        }
                    >
                        <div className='groups pane'>{groupSections}</div>
                        <div className='side pane'>
                            {notes}
                            {groups
                                .filter((group) => {
                                    return group.id === CANDIDATES;
                                })
                                .map(groupSection)}
                        </div>
                    </div>
                </>
            )}
            {lifted !== null && (
                <div
                    aria-hidden
                    className={
                        lifted.landed === null ? 'lifted' : 'lifted landing'
                    }
                    inert
                    ref={moving}
                    style={{
                        height: lifted.height,
                        width: lifted.width,
                    }}
                >
                    {cardInHand(lifted)}
                </div>
            )}
            {zoomed !== null && (
                <Zoom
                    card={zoomed}
                    onClose={() => {
                        setZoomed(null);
                    }}
                />
            )}
        </main>
    );
};

export const DeckPage = () => {
    const { id = '' } = useParams();
    const load = useLoad<Deck>(`/decks/${id}`);
    if (load.data === null) {
        return <Loading error={load.error} />;
    }
    return <Editor load={{ ...load, data: load.data }} />;
};
