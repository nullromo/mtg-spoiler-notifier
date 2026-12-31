# MTG Spoiler Notifier

Watches Scryfall for newly uploaded Magic cards and notifies subscribers over
e-mail and Discord.

Most of the language below exists to keep apart two ideas that used to share one
word: a card the pipeline has *noticed*, and a card somebody has actually
*received*. Confusing them is how notifications go missing.

## Language

**Card name**:
A card's identity throughout this project. Scryfall names are the only handle
the notifier has, so a card that is renamed is a different card.
_Avoid_: Card, title

**Catalog**:
Every card name currently in Scryfall.
_Avoid_: Card list, database, all cards

**Known**:
A card name the pipeline has seen in the catalog. Membership says nothing about
whether anybody was notified — a card can be known and delivered to nobody.
_Avoid_: Reported, sent, recorded, remembered

**Destination**:
One place a notification can be delivered: a single e-mail recipient, a single
Discord server, or the site. Never e-mail or Discord as a whole. The site is one
destination no matter how many accounts it has.
_Avoid_: Subscriber, channel, recipient list

**Delivery**:
One confirmed send of one card to one destination. Confirmation is the only
thing that ends an obligation.
_Avoid_: Notification, broadcast, send

**Outstanding**:
A card a destination has been owed since it became known and has not yet had
delivered.
_Avoid_: Pending, queued, unsent, backlog

**Ledger**:
The record of what is known, what each destination is outstanding, and how long
anything unfetchable has been that way, carried from one run to the next.
_Avoid_: Results, results file, remembered card list

**Bootstrap**:
Adopting the entire current catalog as known and owed to nobody. The one
sanctioned case of recording a card that was never delivered, and it only
happens when a human asks for it.
_Avoid_: Reset, initialise, start over

**Withdrawn**:
A card name that has left the catalog. Scryfall does this to temporary and joke
names, and sometimes restores them later.
_Avoid_: Deleted, removed, expired

**Unfetchable**:
A card name that is in the catalog but that Scryfall will not return a card for.
Ordinary and usually temporary; distinct from withdrawn. How long a name has
been unfetchable is the thing worth knowing, not how many are at any one moment:
Scryfall lists names before the card objects are live, so a preview wave of any
size is ordinary and clears on its own.
_Avoid_: Broken, missing, invalid

**Stuck**:
An unfetchable name that has stayed unfetchable past the grace period. A wave of
previews is unfetchable; a name Scryfall has failed to produce for a week is
stuck. One stuck name fails a run, where a wave of merely unfetchable ones has
to be large before it does.
_Avoid_: Dead, stale, failing

**Card detail**:
What Scryfall says a card is — its faces, its rarity and its page. Fetched
fresh for each delivery and never stored: the ledger holds card names, not card
detail, so nothing here can go stale.
_Avoid_: Card data, card info, card to send

**Face**:
One printed side of a card. Type line, mana cost, oracle text and stats belong
to a face; rarity and the Scryfall page belong to the card. The distinction is
not pedantry — a double-faced card has different stats on each side, and
flattening them into one line put the back face's text under the front face's
picture. Faces do not correspond one-to-one with images: a split card prints
both of its faces on a single one.
_Avoid_: Side, half, mode

### The site

The website where people review new cards and keep their decks. It
receives cards from the notifier and does not look for them itself.

**Site**:
The website as a whole. To the notifier it is a single destination; everything
that happens to a card after that is the site's concern.
_Avoid_: App, platform, service

**Inbox**:
One account's cards that are waiting for a review: the new ones, and any others
that its owner has added to look at later, such as a card that was dismissed
before. It is not a record of deliveries: a card can be delivered to the site and
already be gone from every inbox.
_Avoid_: Feed, queue, notifications

**Spam**:
The second inbox, holding new cards of kinds that are recognizably not for
ordinary decks: playtest cards, planechase cards, Alchemy cards, placeholders,
and promos that have the same card on both sides. Only a kind that can be
recognized with certainty goes here; anything doubtful goes to the inbox.
_Avoid_: Filtered, hidden, set aside, junk

**Printing**:
One version of a card, with its art, its border, and its frame. Most cards have
several, and Scryfall gives each of them an id. The notifier does not know about
printings, because all of them share one card name.
_Avoid_: Version, edition, variant

**Reprints**:
The third inbox, holding printings of cards that existed before, when they have
art, a border, or a frame that the card did not have yet. The site finds them by
itself, so they are not deliveries, and no other destination gets them. A
printing that only repeats what the card had is not here, and neither are the
other printings of a card that is new.
_Avoid_: Variants, treatments, alternate art

**Placeholder**:
A card name that is entirely in quotation marks, given to a preview until its
real name is known. The real name arrives later as a different card.
_Avoid_: Temporary name, joke name

**Review**:
Deciding what happens to one card in an inbox. A review ends with the card being
filed or dismissed, and either one removes it from the inbox.
_Avoid_: Triage, process, read

**Skip**:
To go on to another card without a review. The card stays where it is in the
inbox.
_Avoid_: Snooze, archive, save

**File**:
To make a card a candidate in one or more decks during a review.
_Avoid_: Assign, tag, add

**Dismiss**:
To end a review without filing the card anywhere.
_Avoid_: Delete, reject, archive

**Deck**:
A named list of cards arranged in sections, together with its candidates, its
notes, and its primer. Every deck is public, and only its owner can edit it.
_Avoid_: Deck list, list

**Section**:
A group of cards within a deck, defined and labeled by its owner, such as lands
or ramp. Each one is either in the deck or not in the deck. Cards in a section
that is not in the deck, such as a maybeboard or a sideboard, are shown apart
from it and do not count toward its size. A new deck has one of each, called
Main and Maybeboard. Candidates are not a section.
_Avoid_: Category, tag, board

**Candidate**:
A card filed under a deck that its owner has not decided on yet. It is shown
with the deck but is not part of it, and it stays until the owner moves it into
a section or removes it. Candidates arrive by being filed, while the owner
arranges the sections that are not in the deck by hand.
_Avoid_: Maybe, considering, sideboard, suggestion

**Commander**:
The card a deck's owner has registered as leading it, if any. Any card can be
one, because the site does not judge decks by Magic's rules.
_Avoid_: General, leader

**Color identity**:
For a card, the colors Scryfall says it belongs to. For a deck, the colors its
owner has picked. A card fits a deck when the deck has every color of the card.
Having no colors is what colorless means, for cards and for decks, so colorless
is not a color to pick.
_Avoid_: Colors, color

**Format**:
The way of playing that a deck is for, such as Commander or Modern, if its owner
has picked one. It only decides which warnings the cards get, such as being
banned. The site does not stop anybody from putting any card in any deck.
_Avoid_: Game type, legality

**Preview image**:
The picture of a card that stands for a deck in lists. A deck's owner can pick a
few cards for this, in the deck or not, such as the commanders and a companion.
Until then they are the commanders. They have nothing to do with previews, which
are new cards. The code calls them the pictures.
_Avoid_: Cover, avatar, icon

**Warning**:
A small mark on a card in a deck about something its owner may have missed: the
card is banned in the format of the deck, it is in the deck more than once, or it
is a candidate that is in the deck already.
_Avoid_: Error, violation

**Primer**:
What a deck's owner has written about it, for anybody who opens the deck.
_Avoid_: Description, guide

**Notes**:
The owner's reminders about what a deck still needs. They are about changing the
deck, and the primer is about playing it.
_Avoid_: Comments, to-do list

**Version**:
A deck as it was when its owner saved it. Every save makes one, and an earlier
one can be viewed or restored.
_Avoid_: Revision, snapshot, backup

**Updated**:
When the cards that are in a deck last changed. Saves that only change something
else, such as the maybeboard, the notes, the name, or which section a card is in,
are not updates.
_Avoid_: Saved, edited, modified
