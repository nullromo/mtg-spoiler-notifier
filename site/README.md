# The site

Where new cards go after the notifier finds them. Everybody with an account has
an inbox of new cards, files the interesting ones under their decks as
candidates, and edits the decks here too. The words are defined in
[CONTEXT.md](../.claude/CONTEXT.md).

## How it works

- One Express server has the API and the built React pages, and everything is
  stored in Postgres.
- The notifier sends each new card to `POST /api/deliveries`, with
  `DELIVERY_TOKEN` as the bearer token. The site is a destination in the
  notifier's ledger, so cards wait there while the site is down.
- Once a day the server reads Scryfall's list of every printing of every card,
  for searching and for card details. Card names that leave the list are kept
  and marked, because decks and inboxes can still contain them. This list does
  not put new cards in an inbox, but people can add any card in it to theirs.
- The same list is where reprints come from: printings that the server has not
  seen before, with art or a look that is new for their card. The notifier does
  not know about them, so nobody gets them by e-mail or on Discord.
- Pictures come straight from Scryfall's image server. Each card has one picture
  for the whole site, from its oldest ordinary printing. A Universes Beyond
  printing is used only for cards that have no other.
- Signing up only mails a link. The account is made by whoever opens it, so an
  address that was not confirmed has no account.
- Anybody can use the site, so [limits.ts](server/limits.ts) and the limiters in
  [app.ts](server/app.ts) bound what one account and one visitor can use up. The
  server it runs on is small and shared.
- Migrations run when the server starts.

## Working on it

Node 22.18 or newer, and Docker for the tests.

```sh
npm ci
npm test                      # starts a throwaway Postgres in Docker
npm test -- test/decks.test.ts
npm run typecheck && npm run lint && npm run format-check
```

To run it, start a Postgres, and then the server and the pages:

```sh
docker run --rm -d -p 127.0.0.1:5433:5432 -e POSTGRES_PASSWORD=dev postgres:17-alpine
DATABASE_URL=postgresql://postgres:dev@localhost:5433/postgres \
    PUBLIC_URL=http://localhost:5173 npm start
npm run dev                   # in another terminal, then open port 5173
```

Without `SMTP_URL`, mail is written to the log, including the links for signing
up.

## Settings

| variable         | what it is                                                       |
| ---------------- | ---------------------------------------------------------------- |
| `DATABASE_URL`   | the Postgres to use                                              |
| `PUBLIC_URL`     | where people open the site. It is used in links                  |
| `DELIVERY_TOKEN` | the secret that the notifier sends. Deliveries need it to be set |
| `SMTP_URL`       | the mail server, such as `smtps://user:password@host:465`        |
| `MAIL_FROM`      | the sender of the mail                                           |
| `PORT`           | 4010 unless this is set                                          |

## Deploying

Pushes to `main` that touch the site build an image, push it to
`ghcr.io/nullromo/mtg-spoiler-notifier/site`, and tell Dokploy to deploy it. See
[site.yml](../.github/workflows/site.yml) and
[docker-compose.site.yml](../docker-compose.site.yml).

To set it up on another server:

1. In Dokploy, create a Compose service from this repo, with the compose path
   `./docker-compose.site.yml`, Auto Deploy on, and `.ci-deploy/site` as its
   Watch Paths.
2. Fill in its Environment with `POSTGRES_PASSWORD` and the settings above,
   except `DATABASE_URL` and `PORT`. Hetzner blocks port 465, so Gmail needs
   `smtp://user%40gmail.com:password@smtp.gmail.com:587?requireTLS=true`.
3. Deploy it, because domains can only be added to a service that was deployed
   before. Add the domain for `spoiler-site` on port 4010, and deploy it again.
4. In this repo's settings on GitHub, save the service's webhook URL as the
   secret `DOKPLOY_WEBHOOK_SITE`. Set the variable `SITE_URL` and the secret
   `SECRET_SITE_TOKEN`, which is the `DELIVERY_TOKEN`, to connect the notifier.
5. Back up the database `spoiler` of `spoiler-postgres` every night, to a
   destination that has Encrypt backups on.

To go back to an earlier image, set `IMAGE_TAG` to the full commit hash in the
Environment of the service, and deploy it.

Backups are encrypted with a key that is not stored in this repo, and they
cannot be read without it. To restore one, use Restore on the Backups tab of the
service in Dokploy. That replaces everything in the database, so back up the
current state first. Deploy the site again afterward, because the backup can be
from before a migration, and migrations only run when the server starts.

## Importing decks

`npm run import` copies decks and candidates from a spreadsheet that has one
column for each deck, and from a JSON list of decks from another site. Run it
without options to see how. It changes nothing until it is given `--create`,
puts anything that is not a card into the notes of the deck, and checks
afterwards that every entry arrived.
