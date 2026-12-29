import type { CSSProperties, DragEvent } from 'react';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { deckChanges, deckSize } from '../../shared/decks.ts';
import { formatDeckText } from '../../shared/deckText.ts';
import type { Card, Deck, DeckCard, DeckContent } from '../../shared/types.ts';
import { APIError, api, messageOf } from '../api.ts';
import type { Loaded } from '../hooks.ts';
import { useLoad, useSession, useTitle } from '../hooks.ts';
import { CardImage } from '../parts/card.tsx';
import { CardSearch } from '../parts/CardSearch.tsx';
import { cardWidth, findCardSize, keepCardSize } from '../parts/cardSize.ts';
import { ColorPicker, Cost, Identity } from '../parts/colors.tsx';
import { findView } from '../parts/deckListView.ts';
import { ErrorText, Loading } from '../parts/feedback.tsx';
import { know } from '../parts/knownCards.ts';
import { PasteNames } from '../parts/PasteNames.tsx';
import { Primer } from '../parts/Primer.tsx';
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
    keepDraft,
    moveCard,
    moveSection,
    setQuantity,
    sorted,
    startDraft,
} from './draft.ts';

type View = 'images' | 'list' | 'primer';

const VIEWS: Array<{ id: View; name: string }> = [
    { id: 'list', name: 'List' },
    { id: 'images', name: 'Images' },
    { id: 'primer', name: 'Primer' },
];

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

const GroupOptions = ({ groups }: { groups: Group[] }) => {
    const options = (listed: Group[]) => {
        return listed.map((group) => {
            return (
                <option key={group.id} value={group.id}>
                    {group.name}
                </option>
            );
        });
    };
    const outside = groups.filter((group) => {
        return !group.inDeck && !isFixed(group);
    });
    return (
        <>
            {options(
                groups.filter((group) => {
                    return !outside.includes(group);
                }),
            )}
            {outside.length > 0 && (
                <optgroup label='Not in the deck'>{options(outside)}</optgroup>
            )}
        </>
    );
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
        return deck.mine ? findDraft(deck.id) : null;
    });
    const [view, setView] = useState<View>('list');
    const [cardSize, setCardSize] = useState(findCardSize);
    const [zoomed, setZoomed] = useState<Card | null>(null);
    const [target, setTarget] = useState(CANDIDATES);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    // the version on the server, when it is newer than the one being edited
    const [newer, setNewer] = useState<number | null>(null);
    const [copied, setCopied] = useState(false);
    const dragged = useRef<{ card: DeckCard; from: string } | null>(null);

    useEffect(() => {
        if (deck.mine) {
            keepDraft(deck.id, draft);
        }
    }, [deck.id, deck.mine, draft]);

    useEffect(() => {
        know({ ...deck.cards, ...draft?.cards });
    }, [deck.cards, draft?.cards]);

    const editing = draft !== null;
    const content = draft?.content ?? sorted(deck.content);
    const candidates = draft?.candidates ?? deck.candidates;
    const cards = { ...deck.cards, ...draft?.cards };
    const groups = groupsToShow(content, candidates);
    const changes = deckChanges(deck.content, content);
    const size = plural(deckSize(content));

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
    const stopEditing = () => {
        setDraft(null);
        setError(null);
        setNewer(null);
    };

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
        const { candidatesAdded, candidatesRemoved } =
            draft === null
                ? { candidatesAdded: [], candidatesRemoved: [] }
                : candidateChanges(draft);
        const changed =
            candidatesAdded.length + candidatesRemoved.length > 0 ||
            JSON.stringify(content) !== JSON.stringify(sorted(deck.content));
        if (!changed || window.confirm('Discard your changes?')) {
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
            keepDraft(deck.id, null);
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

    const dropProps = (group: Group) => {
        return editing
            ? {
                  onDragOver: (event: DragEvent) => {
                      event.preventDefault();
                  },
                  onDrop: (event: DragEvent) => {
                      event.preventDefault();
                      const moved = dragged.current;
                      dragged.current = null;
                      if (moved !== null) {
                          change((current) => {
                              return moveCard(
                                  current,
                                  moved.card,
                                  moved.from,
                                  group.id,
                              );
                          });
                      }
                  },
              }
            : {};
    };
    const dragProps = (group: Group, card: DeckCard) => {
        return editing
            ? {
                  draggable: true,
                  onDragStart: () => {
                      dragged.current = { card, from: group.id };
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
        return (
            <header className='group-head'>
                <input
                    aria-label='Section name'
                    maxLength={100}
                    onChange={(event) => {
                        changeSections((sections) => {
                            return sections.map((section) => {
                                return section.id === group.id
                                    ? { ...section, name: event.target.value }
                                    : section;
                            });
                        });
                    }}
                    value={group.name}
                />
                <span>{count}</span>
                <button
                    aria-label={`Move ${group.name} up`}
                    disabled={sameSide[0]?.id === group.id}
                    onClick={() => {
                        change((current) => {
                            return moveSection(current, group.id, -1);
                        });
                    }}
                    type='button'
                >
                    {'\u2191'}
                </button>
                <button
                    aria-label={`Move ${group.name} down`}
                    disabled={sameSide.at(-1)?.id === group.id}
                    onClick={() => {
                        change((current) => {
                            return moveSection(current, group.id, 1);
                        });
                    }}
                    type='button'
                >
                    {'\u2193'}
                </button>
                <label className='in-deck'>
                    <input
                        checked={group.inDeck}
                        onChange={(event) => {
                            changeSections((sections) => {
                                return sections.map((section) => {
                                    return section.id === group.id
                                        ? {
                                              ...section,
                                              inDeck: event.target.checked,
                                          }
                                        : section;
                                });
                            });
                        }}
                        type='checkbox'
                    />
                    In the deck
                </label>
                {count === 0 && (
                    <button
                        className='link'
                        onClick={() => {
                            changeSections((sections) => {
                                return sections.filter((section) => {
                                    return section.id !== group.id;
                                });
                            });
                        }}
                        type='button'
                    >
                        Delete
                    </button>
                )}
            </header>
        );
    };

    const quantityBox = (group: Group, card: DeckCard) => {
        return group.id === CANDIDATES ? null : (
            <input
                aria-label={`Quantity of ${card.name}`}
                className='quantity-box'
                max={999}
                min={1}
                onChange={(event) => {
                    const quantity = Math.round(Number(event.target.value));
                    change((current) => {
                        return setQuantity(
                            current,
                            group.id,
                            card.name,
                            Math.min(Math.max(quantity || 1, 1), 999),
                        );
                    });
                }}
                type='number'
                value={card.quantity}
            />
        );
    };

    const moveBox = (group: Group, card: DeckCard) => {
        return (
            <select
                aria-label={`Move ${card.name}`}
                className='move-box'
                onChange={(event) => {
                    change((current) => {
                        return moveCard(
                            current,
                            card,
                            group.id,
                            event.target.value,
                        );
                    });
                }}
                value=''
            >
                <option value=''>Move to</option>
                <GroupOptions
                    groups={groups.filter((other) => {
                        return other.id !== group.id;
                    })}
                />
                <option value={REMOVE}>Remove</option>
            </select>
        );
    };

    const nameOf = (card: DeckCard) => {
        return (
            <>
                {card.name}
                {cards[card.name]?.gone === true && (
                    <span className='gone'>No longer on Scryfall</span>
                )}
            </>
        );
    };

    const row = (group: Group, card: DeckCard) => {
        const details: Card | undefined = cards[card.name];
        return (
            <li key={card.name} {...dragProps(group, card)}>
                {editing ? (
                    quantityBox(group, card)
                ) : (
                    <span className='quantity'>
                        {group.id === CANDIDATES ? '' : card.quantity}
                    </span>
                )}
                <button
                    className='card-name'
                    data-card={card.name}
                    onClick={() => {
                        setZoomed(details ?? null);
                    }}
                    type='button'
                >
                    {nameOf(card)}
                </button>
                <Cost cost={details?.cost ?? ''} />
                {editing && moveBox(group, card)}
            </li>
        );
    };

    const picture = (group: Group, card: DeckCard) => {
        const details = cards[card.name];
        return (
            <li key={card.name} {...dragProps(group, card)}>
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
                {card.quantity > 1 && (
                    <span className='many'>{card.quantity}</span>
                )}
                {editing && (
                    <span className='picture-tools'>
                        {quantityBox(group, card)}
                        {moveBox(group, card)}
                    </span>
                )}
            </li>
        );
    };

    const notes = editing ? (
        <label className='notes'>
            <h2>Notes</h2>
            <textarea
                onChange={(event) => {
                    changeContent({ notes: event.target.value });
                }}
                placeholder='Notes'
                rows={Math.min(
                    Math.max(content.notes.split('\n').length + 1, 3),
                    16,
                )}
                value={content.notes}
            />
        </label>
    ) : content.notes.trim() === '' ? null : (
        <section className='notes'>
            <h2>Notes</h2>
            <p className='notes-text'>{content.notes}</p>
        </section>
    );

    const groupSection = (group: Group) => {
        return (
            <section
                aria-label={group.name}
                className={
                    group.id === CANDIDATES ? 'group candidates' : 'group'
                }
                key={group.id}
                {...dropProps(group)}
            >
                {heading(group)}
                {group.cards.length === 0 ? (
                    <p className='group-empty'>{group.empty}</p>
                ) : (
                    <ul className={view === 'list' ? 'rows' : 'pictures'}>
                        {group.cards.map((card) => {
                            return view === 'list'
                                ? row(group, card)
                                : picture(group, card);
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
                    change((current) => {
                        return addSection(current, inDeck);
                    });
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
            <div
                className={[
                    'flow',
                    view === 'list' ? 'flow-list' : '',
                    editing ? 'flow-edit' : '',
                ].join(' ')}
            >
                {listed.map(groupSection)}
            </div>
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
                    {editing ? (
                        <input
                            aria-label='Deck name'
                            maxLength={100}
                            onChange={(event) => {
                                changeContent({ name: event.target.value });
                            }}
                            value={content.name}
                        />
                    ) : (
                        <h1>{content.name}</h1>
                    )}
                    <div className='deck-facts muted'>
                        {editing ? (
                            <ColorPicker
                                colors={content.colors}
                                label='Color identity'
                                onChange={(colors) => {
                                    changeContent({ colors });
                                }}
                            />
                        ) : (
                            <Identity colors={content.colors} />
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
                                className='outline'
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
                        <div className='deck-buttons'>
                            <button
                                className='outline'
                                onClick={() => {
                                    void exportText();
                                }}
                                type='button'
                            >
                                {copied ? 'Copied' : 'Export text'}
                            </button>
                            {deck.mine && (
                                <>
                                    <Link
                                        className='outline'
                                        to={`/decks/${deck.id}/history`}
                                    >
                                        History
                                    </Link>
                                    <button
                                        className='primary'
                                        onClick={() => {
                                            setDraft(startDraft(deck));
                                        }}
                                        type='button'
                                    >
                                        Edit
                                    </button>
                                </>
                            )}
                        </div>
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
                        <CardSearch
                            onPick={(card) => {
                                change((current) => {
                                    return addCards(current, target, [card]);
                                });
                            }}
                        />
                        <select
                            aria-label='Section for the new card'
                            onChange={(event) => {
                                setTarget(event.target.value);
                            }}
                            value={target}
                        >
                            <GroupOptions groups={groups} />
                        </select>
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
                <div
                    className='deck-body'
                    style={
                        {
                            '--card-size': `${cardWidth(cardSize)}px`,
                        } as CSSProperties
                    }
                >
                    <div className='groups pane'>
                        {groupSections}
                        {editing && (
                            <button
                                className='danger'
                                onClick={() => {
                                    void remove();
                                }}
                                type='button'
                            >
                                Delete deck
                            </button>
                        )}
                    </div>
                    <div className='side pane'>
                        {notes}
                        {groups
                            .filter((group) => {
                                return group.id === CANDIDATES;
                            })
                            .map(groupSection)}
                    </div>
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
