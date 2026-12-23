// The test runner shared by every test/*.test.ts file.
//
// section() and test() only queue work; run() at the bottom of a file does it.
// Queueing is what lets a test body be async without each call needing to be
// awaited, while still running the tests one at a time in the order they are
// written — some of them stub shared modules or change directory, so they must
// not overlap.

const queue: Array<() => Promise<void> | void> = [];

let failures = 0;

export const section = (name: string) => {
    queue.push(() => {
        console.log(`\n${name}`);
    });
};

export const test = (name: string, body: () => Promise<void> | void) => {
    queue.push(async () => {
        try {
            await body();
            console.log(`  \x1b[32mPASS\x1b[0m ${name}`);
        } catch (error) {
            failures += 1;
            console.log(`  \x1b[31mFAIL\x1b[0m ${name}`);
            console.log(
                String(error)
                    .split('\n')
                    .map((line) => {
                        return `        ${line}`;
                    })
                    .join('\n'),
            );
        }
    });
};

export const run = (label: string) => {
    // Pessimistic until proven otherwise: a promise that does not settle leaves
    // node with nothing to do, and it would exit 0 partway through the queue
    process.exitCode = 1;
    (async () => {
        for (const step of queue) {
            // eslint-disable-next-line no-await-in-loop
            await step();
        }
        console.log();
        if (failures > 0) {
            console.log(`${failures} ${label} check(s) failed`);
            return;
        }
        console.log(`all ${label} checks passed`);
        process.exitCode = 0;
    })().catch(console.error);
};
