# The site finds reprints in Scryfall's daily file

The notifier tells cards apart by name, so a printing of an old card with new
art is invisible to it. Reprints are wanted on the site and nowhere else. The
site already downloads Scryfall's daily file of every printing, so it finds
them there: it remembers the id of every printing it has seen, and compares the
art and the look of each new one with what the card had before.

This is a second path into the site, which
[0003](0003-site-is-a-destination.md) avoids for new cards. The reasons given
there do not apply, because no other part of the project detects reprints, so
there is nothing to disagree with.

## Considered options

**Search for `order:spoiled` in the notifier.** It would find reprints sooner,
but the ledger would have to track every printing, and each destination would
have to be told which kind of card it gets. A search also returns one page at a
time and does not say what is new since the last one, so a large release
between two runs could be missed.

**Trust Scryfall's `is:reprint new:art`.** It does not find old art with a new
border or frame.

## Consequences

**A reprint shows up within about a day.** The file is made once a day, and the
site looks for a new one every hour.

**A reprint that fails to be read is not lost.** Printings are remembered in the
same transaction that stores the reprints, and one without a picture is not
remembered until it has a picture.

**Reading the file needs memory for every card at once.** The server limits the
process to 192 MB, so what is kept for each card has to stay small.
