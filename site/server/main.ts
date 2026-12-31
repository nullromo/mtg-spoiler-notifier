import path from 'node:path';
import { createApp } from './app.ts';
import { refreshCatalog } from './catalog.ts';
import { readConfig } from './config.ts';
import { connect, migrate } from './database.ts';
import { createMailer } from './mail.ts';

const HOUR_MS = 60 * 60 * 1000;

const config = readConfig(process.env);
const database = connect(config.databaseURL);
const applied = await migrate(database);
if (applied.length > 0) {
    console.log('Applied migrations:', applied.join(', '));
}

const { accounts, app } = createApp({
    config,
    database,
    sendMail: createMailer(config),
    webRoot: path.resolve(import.meta.dirname, '../dist'),
});

const server = app.listen(config.port, (error) => {
    if (error !== undefined) {
        throw error;
    }
    console.log(`Listening on port ${config.port} for ${config.publicURL}.`);
});

// A failure here leaves the cards from the last good download in place, and
// the next hour tries again
const housekeeping = async () => {
    await accounts.removeExpired(new Date());
    const read = await refreshCatalog(database);
    if (read !== null) {
        console.log(
            `Read ${read.count} cards from Scryfall, with ${read.reprints} new reprints. ${read.unreadable} could not be read.`,
        );
    }
};
const runHousekeeping = () => {
    housekeeping().catch((error: unknown) => {
        console.error('Housekeeping failed:', error);
    });
};
runHousekeeping();
const timer = setInterval(runHousekeeping, HOUR_MS);

const stop = () => {
    clearInterval(timer);
    server.close(() => {
        database.destroy().catch(console.error);
    });
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
