# The site is a destination, not a second detector

The planned website needs every new card, and it could have detected them from
its server on a reliable timer. Instead the existing GitHub job delivers cards
to it, and the ledger tracks the site as one more **destination** beside the
e-mail recipients and Discord servers. This keeps a single definition of "new",
and it gives the site the guarantee that already exists: a card stays
outstanding until the site confirms that it has stored it.

## Considered options

**Move the whole notifier to the server.** Rejected because it means migrating
the ledger and tying the Discord posts to the server's uptime, when the current
job works.

**Run a second detector for the site.** Rejected because two detectors can
disagree about what is new, and a card missed by only one of them is hard to
notice.

**Check deliveries against Scryfall's daily card file.** The site needs that
file for searching and deck lists, so it could also flag cards that the job
missed. Rejected in favor of trusting the ledger, which avoids a second path
into the inbox that would need protection against duplicates.

## Consequences

**Cards arrive only as often as GitHub runs the job.** The schedule asks for
every thirty minutes, but between 2026-10-24 and 2026-12-23 it ran about three
times a day.

**The site must confirm only after a card is safely stored.** Confirmation ends
the obligation, so confirming any earlier can lose the card.

**A repeated delivery must be harmless.** A run that is killed after the site
stores a card, but before the ledger is saved, delivers that card again.

**A renamed card arrives as a new card.** The notifier identifies cards by name,
and the site keeps that rule rather than trying to connect the two. A candidate
whose name has been withdrawn from Scryfall is kept and labeled, not removed.
