// Direct tests for the delivery ledger's rules.
//
// These exist because test/regression.sh can only reach this logic by running
// the whole notifier against fake services and grepping its output, which is
// the right tool for proving "across real runs, nothing is lost or duplicated"
// and the wrong one for "a card evicted while still owed also leaves `known`".
// This file covers the rules; that script covers the artifact hand-off those
// rules ride on.

import assert from 'assert';
import type { Ledger, RunStats } from '../src/deliveryLedger';
import {
    DeliveryLedger,
    MAX_FETCH_FAILURES_PER_RUN,
    STALLED_OUTSTANDING_THRESHOLD,
    STALL_TIMEOUT_MS,
    UNFETCHABLE_GRACE_MS,
} from '../src/deliveryLedger';
import { run, section, test } from './harness';

const NOW = new Date('2026-08-01T12:00:00.000Z');
const EMAIL = 'email:someone***AT***example.com';
const QUOYLES = 'discord:quoyles-quarters';
const EAST_BAY = 'discord:east-bay-magic';
const ACTIVE = [EMAIL, QUOYLES, EAST_BAY];

const loaded = (contents: string): Ledger => {
    const load = DeliveryLedger.parse(contents);
    assert.strictEqual(load.status, 'loaded', `expected ${contents} to load`);
    if (load.status !== 'loaded') {
        throw new Error('unreachable');
    }
    return load.ledger;
};

const unreadable = (contents: string) => {
    return DeliveryLedger.parse(contents).status;
};

const noStats = (): RunStats => {
    return { attempted: {}, delivered: {}, fetchFailures: 0 };
};

// a ledger in which `count` cards have been unfetchable for `ageMs`, all of
// them still owed to EMAIL — health() only counts names somebody active is
// still waiting on
const unfetchableFor = (count: number, ageMs: number): Ledger => {
    const names = Array.from({ length: count }, (_, index) => {
        return `Stuck ${index}`;
    });
    const since = new Date(NOW.getTime() - ageMs).toISOString();
    const unfetchableSince: Partial<Record<string, string>> = {};
    names.forEach((cardName) => {
        unfetchableSince[cardName] = since;
    });
    return {
        known: names,
        lastDeliveredAt: { [EMAIL]: NOW.toISOString() },
        outstanding: { [EMAIL]: names },
        unfetchableSince,
    };
};

// ---------------------------------------------------------------------------
section('parse: reading the ledger off disk');

test('migrates the legacy flat card-name array', () => {
    const ledger = loaded('["Bravo", "Alpha"]');
    assert.deepStrictEqual(ledger.known, ['Alpha', 'Bravo']);
    // the flat list meant "reported to everybody", so nobody is owed anything
    assert.deepStrictEqual(ledger.outstanding, {});
});

test('an empty legacy array loads rather than being unreadable', () => {
    // the #10 distinction: deliberately empty is a real answer that authorises
    // a bootstrap, unreadable is not
    assert.deepStrictEqual(loaded('[]').known, []);
});

test('reads the ledger object', () => {
    const ledger = loaded(
        JSON.stringify({
            known: ['Alpha', 'Bravo'],
            lastDeliveredAt: { [EMAIL]: NOW.toISOString() },
            outstanding: { [EMAIL]: ['Bravo'] },
        }),
    );
    assert.deepStrictEqual(ledger.outstanding[EMAIL], ['Bravo']);
});

test('rejects invalid JSON', () => {
    assert.strictEqual(unreadable('{not json'), 'unreadable');
});

test('rejects a shape that is neither array nor object', () => {
    assert.strictEqual(unreadable('42'), 'unreadable');
});

test('rejects a missing or non-string known list', () => {
    assert.strictEqual(
        unreadable('{"lastDeliveredAt":{},"outstanding":{}}'),
        'unreadable',
    );
    assert.strictEqual(
        unreadable('{"known":[1],"lastDeliveredAt":{},"outstanding":{}}'),
        'unreadable',
    );
});

test('rejects an outstanding list that is not an array of names', () => {
    assert.strictEqual(
        unreadable(
            '{"known":["Alpha"],"lastDeliveredAt":{},"outstanding":{"email:a":"Alpha"}}',
        ),
        'unreadable',
    );
});

test('rejects a card owed but not known', () => {
    // salvaging `known` here and resetting `outstanding` would silently mark
    // every owed card as delivered, which is the failure this format prevents
    assert.strictEqual(
        unreadable(
            '{"known":["Alpha"],"lastDeliveredAt":{},"outstanding":{"email:a":["Bravo"]}}',
        ),
        'unreadable',
    );
});

test('rejects a lastDeliveredAt that is not a timestamp', () => {
    assert.strictEqual(
        unreadable(
            '{"known":[],"lastDeliveredAt":{"email:a":"whenever"},"outstanding":{}}',
        ),
        'unreadable',
    );
});

test('rejects a ledger with a section missing or of the wrong type', () => {
    // each one is a different way for the artifact to be damaged, and any of
    // them loading as "nothing owed" would silently discard deliveries
    const valid = { known: [], lastDeliveredAt: {}, outstanding: {} };
    assert.strictEqual(unreadable(JSON.stringify(valid)), 'loaded');
    [
        { ...valid, outstanding: undefined },
        { ...valid, outstanding: [] },
        { ...valid, lastDeliveredAt: undefined },
        { ...valid, lastDeliveredAt: 'yesterday' },
        { ...valid, unfetchableSince: [] },
    ].forEach((damaged) => {
        const contents = JSON.stringify(damaged);
        assert.strictEqual(unreadable(contents), 'unreadable', contents);
    });
});

test('serialize round-trips and preserves queue order', () => {
    const before: Ledger = {
        known: ['Alpha', 'Bravo', 'Charlie'],
        lastDeliveredAt: {},
        // deliberately not alphabetical: this is a queue, not a set
        outstanding: { [EMAIL]: ['Charlie', 'Alpha', 'Bravo'] },
        unfetchableSince: {},
    };
    const after = loaded(DeliveryLedger.serialize(before));
    assert.deepStrictEqual(after.outstanding[EMAIL], [
        'Charlie',
        'Alpha',
        'Bravo',
    ]);
});

// ---------------------------------------------------------------------------
section('ensureDestinations: arrivals start caught up');

test('a destination the ledger has never seen is owed nothing', () => {
    const ledger = DeliveryLedger.ensureDestinations(
        {
            known: ['Alpha', 'Bravo'],
            lastDeliveredAt: {},
            outstanding: {},
            unfetchableSince: {},
        },
        ACTIVE,
        NOW,
    );
    // adding a recipient must not owe them the entire back catalogue
    ACTIVE.forEach((id) => {
        assert.deepStrictEqual(ledger.outstanding[id], []);
    });
});

test('a new destination gets a stall clock so the 72h tripwire has a start', () => {
    const ledger = DeliveryLedger.ensureDestinations(
        DeliveryLedger.empty(),
        [EMAIL],
        NOW,
    );
    assert.strictEqual(ledger.lastDeliveredAt[EMAIL], NOW.toISOString());
});

test('an existing destination is left exactly as it was', () => {
    const before: Ledger = {
        known: ['Alpha'],
        lastDeliveredAt: { [EMAIL]: '2020-01-01T00:00:00.000Z' },
        outstanding: { [EMAIL]: ['Alpha'] },
        unfetchableSince: {},
    };
    const after = DeliveryLedger.ensureDestinations(before, [EMAIL], NOW);
    assert.deepStrictEqual(after.outstanding[EMAIL], ['Alpha']);
    assert.strictEqual(
        after.lastDeliveredAt[EMAIL],
        '2020-01-01T00:00:00.000Z',
    );
});

// ---------------------------------------------------------------------------
section('detect: new cards join every active queue');

test('a newly seen card is owed to every active destination', () => {
    const { detected, ledger } = DeliveryLedger.detect(
        DeliveryLedger.ensureDestinations(DeliveryLedger.empty(), ACTIVE, NOW),
        ['Alpha', 'Bravo'],
        ACTIVE,
    );
    assert.deepStrictEqual(detected, ['Alpha', 'Bravo']);
    assert.deepStrictEqual(ledger.known, ['Alpha', 'Bravo']);
    ACTIVE.forEach((id) => {
        assert.deepStrictEqual(ledger.outstanding[id], ['Alpha', 'Bravo']);
    });
});

test('an orphaned destination does not accrue new cards', () => {
    const orphan = 'email:departed***AT***example.com';
    const { ledger } = DeliveryLedger.detect(
        {
            known: ['Alpha'],
            lastDeliveredAt: {},
            outstanding: { [EMAIL]: [], [orphan]: ['Alpha'] },
            unfetchableSince: {},
        },
        ['Alpha', 'Bravo'],
        [EMAIL],
    );
    // frozen at what they were owed when they left, so re-adding them delivers
    // that and nothing else
    assert.deepStrictEqual(ledger.outstanding[orphan], ['Alpha']);
    assert.deepStrictEqual(ledger.outstanding[EMAIL], ['Bravo']);
});

test('detection appends, so older cards keep their place in the queue', () => {
    const { ledger } = DeliveryLedger.detect(
        {
            known: ['Alpha'],
            lastDeliveredAt: {},
            outstanding: { [EMAIL]: ['Alpha'] },
            unfetchableSince: {},
        },
        ['Alpha', 'Bravo'],
        [EMAIL],
    );
    assert.deepStrictEqual(ledger.outstanding[EMAIL], ['Alpha', 'Bravo']);
});

test('nothing new in the catalog leaves the ledger exactly as it was', () => {
    const ledger = loaded('["Alpha", "Bravo"]');
    const detection = DeliveryLedger.detect(ledger, ['Alpha'], ACTIVE);
    assert.deepStrictEqual(detection.detected, []);
    assert.deepStrictEqual(detection.ledger, ledger);
});

test('a bootstrap records the whole catalog and owes it to nobody', () => {
    const ledger = DeliveryLedger.adoptCatalog(['Bravo', 'Alpha'], ACTIVE, NOW);
    assert.deepStrictEqual(ledger.known, ['Alpha', 'Bravo']);
    assert.deepStrictEqual(DeliveryLedger.queue(ledger, ACTIVE), []);
    // and the next run sees nothing new, so nothing goes out late either
    assert.deepStrictEqual(
        DeliveryLedger.detect(ledger, ['Alpha', 'Bravo'], ACTIVE).detected,
        [],
    );
});

// ---------------------------------------------------------------------------
section('evictWithdrawn: cards that leave the catalog');

test('a withdrawn card stops being owed by anybody', () => {
    const { evicted, ledger } = DeliveryLedger.evictWithdrawn(
        {
            known: ['Alpha', 'Gone'],
            lastDeliveredAt: {},
            outstanding: { [EMAIL]: ['Alpha', 'Gone'], [QUOYLES]: ['Gone'] },
            unfetchableSince: {},
        },
        ['Alpha'],
        ACTIVE,
    );
    assert.deepStrictEqual(evicted, ['Gone']);
    assert.deepStrictEqual(ledger.outstanding[EMAIL], ['Alpha']);
    assert.deepStrictEqual(ledger.outstanding[QUOYLES], []);
});

test('a card evicted while an active destination still owed it leaves known', () => {
    // Scryfall withdraws and restores temporary names. Without this the
    // restored card would never be re-detected and Quoyle's would never get it
    const { ledger } = DeliveryLedger.evictWithdrawn(
        {
            known: ['Gone'],
            lastDeliveredAt: {},
            outstanding: { [EMAIL]: [], [QUOYLES]: ['Gone'] },
            unfetchableSince: {},
        },
        [],
        ACTIVE,
    );
    assert.deepStrictEqual(ledger.known, []);
});

test('a fully delivered card that leaves the catalog stays known', () => {
    // nobody is owed it, so a flicker back must not re-notify anybody
    const { evicted, ledger } = DeliveryLedger.evictWithdrawn(
        {
            known: ['Gone'],
            lastDeliveredAt: {},
            outstanding: { [EMAIL]: [], [QUOYLES]: [] },
            unfetchableSince: {},
        },
        [],
        ACTIVE,
    );
    assert.deepStrictEqual(evicted, []);
    assert.deepStrictEqual(ledger.known, ['Gone']);
});

test('a card owed only by an orphan is evicted but stays known', () => {
    // dropping it from known for a departed recipient's sake would re-notify
    // everybody else on a flicker back
    const orphan = 'email:departed***AT***example.com';
    const { ledger } = DeliveryLedger.evictWithdrawn(
        {
            known: ['Gone'],
            lastDeliveredAt: {},
            outstanding: { [EMAIL]: [], [orphan]: ['Gone'] },
            unfetchableSince: {},
        },
        [],
        [EMAIL],
    );
    assert.deepStrictEqual(ledger.known, ['Gone']);
    assert.deepStrictEqual(ledger.outstanding[orphan], []);
});

// ---------------------------------------------------------------------------
section('queue, delivery and rotation');

test('the queue is every owed card once, in order', () => {
    const work = DeliveryLedger.queue(
        {
            known: ['Alpha', 'Bravo', 'Charlie'],
            lastDeliveredAt: {},
            outstanding: {
                [EMAIL]: ['Alpha', 'Bravo'],
                [QUOYLES]: ['Alpha', 'Charlie'],
            },
            unfetchableSince: {},
        },
        ACTIVE,
    );
    assert.deepStrictEqual(work, ['Alpha', 'Bravo', 'Charlie']);
});

test('delivery removes the card from that destination only', () => {
    const before: Ledger = {
        known: ['Alpha'],
        lastDeliveredAt: {},
        outstanding: { [EMAIL]: ['Alpha'], [QUOYLES]: ['Alpha'] },
        unfetchableSince: {},
    };
    const after = DeliveryLedger.markDelivered(before, 'Alpha', EMAIL, NOW);
    assert.deepStrictEqual(after.outstanding[EMAIL], []);
    // the whole point: delivered to A but not B is now expressible
    assert.deepStrictEqual(after.outstanding[QUOYLES], ['Alpha']);
    assert.strictEqual(after.lastDeliveredAt[EMAIL], NOW.toISOString());
});

test('delivery leaves the card known', () => {
    const after = DeliveryLedger.markDelivered(
        {
            known: ['Alpha'],
            lastDeliveredAt: {},
            outstanding: {},
            unfetchableSince: {},
        },
        'Alpha',
        EMAIL,
        NOW,
    );
    assert.deepStrictEqual(after.known, ['Alpha']);
});

test('an unfetchable card rotates to the back of every queue holding it', () => {
    // "Wargling" is in the catalog but has no card behind it. Left at the head
    // of the queue it would be retried first every run, forever
    const after = DeliveryLedger.rotateToBack(
        {
            known: ['Wargling', 'Alpha'],
            lastDeliveredAt: {},
            outstanding: {
                [EMAIL]: ['Wargling', 'Alpha'],
                [QUOYLES]: ['Alpha'],
            },
            unfetchableSince: {},
        },
        'Wargling',
    );
    assert.deepStrictEqual(after.outstanding[EMAIL], ['Alpha', 'Wargling']);
    assert.deepStrictEqual(after.outstanding[QUOYLES], ['Alpha']);
});

// ---------------------------------------------------------------------------
section('unfetchableSince: how long a card has been unfetchable');

test('a ledger written before the field existed loads with an empty clock', () => {
    // purely additive, so refusing to run over the artifact from the run before
    // the upgrade would be a self-inflicted outage
    const ledger = loaded(
        '{"known": ["Alpha"], "lastDeliveredAt": {}, "outstanding": {}}',
    );
    assert.deepStrictEqual(ledger.unfetchableSince, {});
});

test('an unfetchableSince that is not a timestamp is unreadable', () => {
    assert.strictEqual(
        unreadable(
            '{"known": [], "lastDeliveredAt": {}, "outstanding": {}, "unfetchableSince": {"Alpha": "soon"}}',
        ),
        'unreadable',
    );
});

test('the clock survives a serialize/parse round trip', () => {
    const before = DeliveryLedger.markUnfetchable(
        DeliveryLedger.empty(),
        'Wargling',
        NOW,
    );
    const after = loaded(DeliveryLedger.serialize(before));
    assert.deepStrictEqual(after.unfetchableSince, {
        Wargling: NOW.toISOString(),
    });
});

test('marking records the first failure and later ones do not reset it', () => {
    const first = DeliveryLedger.markUnfetchable(
        DeliveryLedger.empty(),
        'Wargling',
        NOW,
    );
    const later = new Date(NOW.getTime() + UNFETCHABLE_GRACE_MS);
    const second = DeliveryLedger.markUnfetchable(first, 'Wargling', later);
    // re-stamping every run would reset the clock every thirty minutes and
    // nothing could ever age past the grace period
    assert.strictEqual(second.unfetchableSince.Wargling, NOW.toISOString());
});

test('a successful fetch clears the clock', () => {
    const marked = DeliveryLedger.markUnfetchable(
        DeliveryLedger.empty(),
        'Wargling',
        NOW,
    );
    const cleared = DeliveryLedger.clearUnfetchable(marked, 'Wargling');
    assert.deepStrictEqual(cleared.unfetchableSince, {});
});

test("clearing or withdrawing one card leaves other cards' clocks alone", () => {
    const ledger: Ledger = {
        known: ['Alpha', 'Gone', 'Wargling'],
        lastDeliveredAt: {},
        outstanding: { [EMAIL]: ['Alpha', 'Gone', 'Wargling'] },
        unfetchableSince: {
            Alpha: NOW.toISOString(),
            Gone: NOW.toISOString(),
            Wargling: NOW.toISOString(),
        },
    };
    const cleared = DeliveryLedger.clearUnfetchable(ledger, 'Alpha');
    assert.deepStrictEqual(Object.keys(cleared.unfetchableSince), [
        'Gone',
        'Wargling',
    ]);
    const evicted = DeliveryLedger.evictWithdrawn(
        cleared,
        ['Alpha', 'Wargling'],
        [EMAIL],
    );
    assert.deepStrictEqual(Object.keys(evicted.ledger.unfetchableSince), [
        'Wargling',
    ]);
});

test('a withdrawn card takes its clock with it', () => {
    const marked = DeliveryLedger.markUnfetchable(
        {
            known: ['Alpha', 'Gone'],
            lastDeliveredAt: {},
            outstanding: { [EMAIL]: ['Alpha', 'Gone'] },
            unfetchableSince: {},
        },
        'Gone',
        NOW,
    );
    const { ledger } = DeliveryLedger.evictWithdrawn(
        marked,
        ['Alpha'],
        [EMAIL],
    );
    // Scryfall restores withdrawn names, and one that comes back is re-detected
    // and starts a fresh clock: the grace period is about the current absence
    assert.deepStrictEqual(ledger.unfetchableSince, {});
});

test('stuckUnfetchable reports only names past the grace period', () => {
    const now = new Date(NOW.getTime() + 2 * UNFETCHABLE_GRACE_MS);
    let ledger: Ledger = {
        known: ['Fresh', 'Stale'],
        lastDeliveredAt: {},
        outstanding: { [EMAIL]: ['Fresh', 'Stale'] },
        unfetchableSince: {},
    };
    ledger = DeliveryLedger.markUnfetchable(ledger, 'Stale', NOW);
    ledger = DeliveryLedger.markUnfetchable(ledger, 'Fresh', now);
    assert.deepStrictEqual(
        DeliveryLedger.stuckUnfetchable(ledger, [EMAIL], now),
        ['Stale'],
    );
});

// ---------------------------------------------------------------------------
section('health: what fails the run');

test('one card stuck past the grace period fails the run', () => {
    // no count of week-old unfetchable names is ordinary, so one is enough
    const report = DeliveryLedger.health(
        unfetchableFor(1, UNFETCHABLE_GRACE_MS + 1000),
        [EMAIL],
        noStats(),
        NOW,
    );
    assert.strictEqual(report.healthy, false);
});

test('a card unfetchable but still inside the grace period is healthy', () => {
    const report = DeliveryLedger.health(
        unfetchableFor(1, UNFETCHABLE_GRACE_MS - 1000),
        [EMAIL],
        noStats(),
        NOW,
    );
    assert.strictEqual(report.healthy, true);
});

test('a preview wave inside the grace period is healthy', () => {
    // the regression this mechanism exists for: Scryfall lists names before the
    // card objects are live, so a wave of them 404s on every run until it
    // clears. Counting those per run at a threshold of ten failed eleven runs
    // in a row between 2026-09-11 and 2026-09-13 over one such wave
    const wave = MAX_FETCH_FAILURES_PER_RUN;
    const report = DeliveryLedger.health(
        unfetchableFor(wave, UNFETCHABLE_GRACE_MS - 1000),
        [EMAIL],
        { ...noStats(), fetchFailures: wave },
        NOW,
    );
    assert.strictEqual(report.healthy, true);
});

test('too many fetch failures in one run fails it even when all are fresh', () => {
    // the other half of the rule: enough names failing at once means fetching
    // is broken, whatever their age
    const wave = MAX_FETCH_FAILURES_PER_RUN + 1;
    const report = DeliveryLedger.health(
        unfetchableFor(wave, UNFETCHABLE_GRACE_MS - 1000),
        [EMAIL],
        { ...noStats(), fetchFailures: wave },
        NOW,
    );
    assert.strictEqual(report.healthy, false);
});

test('a card stuck past the grace period but owed to nobody active is healthy', () => {
    // a departed destination's queue is frozen and never fetched again, so its
    // names would otherwise sit past the grace period forever
    const stuck = unfetchableFor(1, UNFETCHABLE_GRACE_MS + 1000);
    const report = DeliveryLedger.health(stuck, [QUOYLES], noStats(), NOW);
    assert.strictEqual(report.healthy, true);
});

test('a set release with deliveries succeeding is healthy', () => {
    // a big backlog on its own must not page anybody: this is exactly what a
    // few hundred cards arriving at once looks like
    const backlog = Array.from({ length: 300 }, (_, index) => {
        return `Card ${index}`;
    });
    const report = DeliveryLedger.health(
        {
            known: backlog,
            lastDeliveredAt: { [EMAIL]: NOW.toISOString() },
            outstanding: { [EMAIL]: backlog },
            unfetchableSince: {},
        },
        [EMAIL],
        {
            attempted: { [EMAIL]: 20 },
            delivered: { [EMAIL]: 20 },
            fetchFailures: 0,
        },
        NOW,
    );
    assert.strictEqual(report.healthy, true);
});

test('a badly backed-up destination delivering nothing fails the run', () => {
    const backlog = Array.from(
        { length: STALLED_OUTSTANDING_THRESHOLD + 1 },
        (_, index) => {
            return `Card ${index}`;
        },
    );
    const report = DeliveryLedger.health(
        {
            known: backlog,
            lastDeliveredAt: { [EMAIL]: NOW.toISOString() },
            outstanding: { [EMAIL]: backlog },
            unfetchableSince: {},
        },
        [EMAIL],
        { attempted: { [EMAIL]: 5 }, delivered: {}, fetchFailures: 0 },
        NOW,
    );
    assert.strictEqual(report.healthy, false);
});

test('a destination silent for over 72 hours fails the run even with a tiny backlog', () => {
    // the quiet-stretch case: too few cards arriving for the size rule to fire
    const report = DeliveryLedger.health(
        {
            known: ['Alpha'],
            lastDeliveredAt: {
                [QUOYLES]: new Date(
                    NOW.getTime() - STALL_TIMEOUT_MS - 1000,
                ).toISOString(),
            },
            outstanding: { [QUOYLES]: ['Alpha'] },
            unfetchableSince: {},
        },
        [QUOYLES],
        noStats(),
        NOW,
    );
    assert.strictEqual(report.healthy, false);
});

test('a destination silent for over 72 hours but owed nothing is healthy', () => {
    // nothing to deliver is not the same as failing to deliver
    const report = DeliveryLedger.health(
        {
            known: ['Alpha'],
            lastDeliveredAt: {
                [QUOYLES]: new Date(
                    NOW.getTime() - STALL_TIMEOUT_MS - 1000,
                ).toISOString(),
            },
            outstanding: { [QUOYLES]: [] },
            unfetchableSince: {},
        },
        [QUOYLES],
        noStats(),
        NOW,
    );
    assert.strictEqual(report.healthy, true);
});

test('a single failed delivery does not fail the run', () => {
    // ordinary, tracked, self-healing state. Paging on it at a 30-minute
    // cadence teaches everyone to ignore the alert
    const report = DeliveryLedger.health(
        {
            known: ['Alpha'],
            lastDeliveredAt: { [QUOYLES]: NOW.toISOString() },
            outstanding: { [QUOYLES]: ['Alpha'] },
            unfetchableSince: {},
        },
        [QUOYLES],
        { attempted: { [QUOYLES]: 1 }, delivered: {}, fetchFailures: 0 },
        NOW,
    );
    assert.strictEqual(report.healthy, true);
});

// ---------------------------------------------------------------------------
section('summarize: who is behind, and by how much');

test('the summary names every active destination, even the caught-up ones', () => {
    const lines = DeliveryLedger.summarize(
        {
            known: ['Wargling'],
            lastDeliveredAt: {},
            outstanding: {
                [EMAIL]: [],
                [EAST_BAY]: [],
                [QUOYLES]: ['Wargling'],
            },
            unfetchableSince: {},
        },
        ACTIVE,
    );
    assert.strictEqual(lines.length, 3);
    assert.ok(
        lines.some((line) => {
            return line.includes(QUOYLES) && line.includes('Wargling');
        }),
        lines.join('\n'),
    );
    // a destination owed nothing still gets a line, so "everyone is caught up"
    // is visible rather than inferred from an absence
    assert.ok(
        lines.some((line) => {
            return line.includes(EMAIL) && line.trimEnd().endsWith('0');
        }),
        lines.join('\n'),
    );
});

test('the summary flags a destination that is no longer subscribed', () => {
    const orphan = 'email:departed***AT***example.com';
    const lines = DeliveryLedger.summarize(
        {
            known: ['Alpha'],
            lastDeliveredAt: {},
            outstanding: { [EMAIL]: [], [orphan]: ['Alpha'] },
            unfetchableSince: {},
        },
        [EMAIL],
    );
    assert.ok(
        lines.some((line) => {
            return (
                line.includes(orphan) && line.includes('no longer subscribed')
            );
        }),
        lines.join('\n'),
    );
});

run('deliveryLedger');
