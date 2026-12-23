import assert from 'assert';
import { run, section, test } from './harness';

// discordServers is built while the module loads and refuses to exist without
// its webhooks, so they have to be in the environment before it is imported
process.env.SECRET_QUOYLES_QUARTERS_DISCORD_WEBHOOK =
    'https://discord.invalid/quoyle';
process.env.SECRET_EAST_BAY_MAGIC_DISCORD_WEBHOOK =
    'https://discord.invalid/east-bay';
const load = async () => {
    // eslint-disable-next-line import/dynamic-import-chunkname
    return import('../src/discordData');
};

// ---------------------------------------------------------------------------
section('DiscordServer: one place a card can be delivered');

test('a missing webhook is refused, and the message says whose it is', async () => {
    const { DiscordServer } = await load();
    assert.throws(() => {
        return new DiscordServer('some-id', 'Some Server', {}, '');
    }, /Some Server/);
});

test('the ledger key comes from the ID, so renaming a server is safe', async () => {
    const { DiscordServer } = await load();
    const before = new DiscordServer('some-id', 'Old Name', {}, 'https://a');
    const after = new DiscordServer('some-id', 'New Name', {}, 'https://a');
    assert.strictEqual(before.destinationId(), 'discord:some-id');
    assert.strictEqual(after.destinationId(), before.destinationId());
});

// ---------------------------------------------------------------------------
section('discordServers: the servers that are actually subscribed');

test('the ledger keys already in use have not changed', async () => {
    // a changed key looks like a brand-new destination, which is treated as
    // caught up, so everything that server was still owed would be discarded
    const { discordServers } = await load();
    const ids = discordServers.map((server) => {
        return server.destinationId();
    });
    assert.ok(ids.includes('discord:quoyles-quarters'), ids.join());
    assert.ok(ids.includes('discord:east-bay-magic'), ids.join());
    assert.strictEqual(new Set(ids).size, ids.length, 'keys must be unique');
});

test('each server posts to its own webhook', async () => {
    const { discordServers } = await load();
    const webhookFor = (id: string) => {
        return discordServers.find((server) => {
            return server.id === id;
        })?.webhookURI;
    };
    assert.strictEqual(
        webhookFor('quoyles-quarters'),
        'https://discord.invalid/quoyle',
    );
    assert.strictEqual(
        webhookFor('east-bay-magic'),
        'https://discord.invalid/east-bay',
    );
});

test('every emoji is well formed and belongs to its symbol', async () => {
    // these tables are typed in by hand, and a wrong entry shows up as the
    // wrong mana cost in somebody's channel rather than as an error
    const { discordServers } = await load();
    discordServers.forEach((server) => {
        Object.entries(server.emojiDictionary).forEach(([symbol, emoji]) => {
            const name = `mana${symbol.replace('/', '').toLowerCase()}`;
            assert.match(
                emoji ?? '',
                new RegExp(`^<:${name}:\\d+>$`),
                `${server.name} ${symbol}`,
            );
        });
    });
});

test('every server has an emoji for the same set of symbols', async () => {
    const { discordServers } = await load();
    const [first, ...rest] = discordServers.map((server) => {
        return Object.keys(server.emojiDictionary).sort();
    });
    rest.forEach((symbols) => {
        assert.deepStrictEqual(symbols, first);
    });
});

run('discordData');
