import { isIPv6 } from 'node:net';
import type { Request } from 'express';
import type { z } from 'zod';

// an error whose message is meant for the person using the site. Anything in
// `data` is sent along with it
export class HTTPError extends Error {
    public readonly data: Record<string, unknown>;

    public readonly status: number;

    public constructor(
        status: number,
        message: string,
        data: Record<string, unknown> = {},
    ) {
        super(message);
        this.data = data;
        this.status = status;
    }
}

export const readBody = <T>(schema: z.ZodType<T>, request: Request): T => {
    const result = schema.safeParse(request.body);
    if (!result.success) {
        const [issue] = result.error.issues;
        throw new HTTPError(400, issue?.message ?? 'That request is invalid.');
    }
    return result.data;
};

export const pathPart = (request: Request, name: string) => {
    const value = request.params[name];
    if (typeof value !== 'string') {
        throw new HTTPError(404, 'Not found.');
    }
    return value;
};

// Who a request comes from, for limiting how much one visitor can do. An IPv6
// connection has a whole block of addresses, and the block counts as one
export const visitorOf = (address: string) => {
    if (!isIPv6(address) || address.includes('.')) {
        return address;
    }
    const [start = '', end] = address.split('::');
    const groups = (text: string) => {
        return text === '' ? [] : text.split(':');
    };
    const before = groups(start);
    const after = groups(end ?? '');
    const zeros = Array.from(
        { length: 8 - before.length - after.length },
        () => {
            return '0';
        },
    );
    return [...before, ...zeros, ...after]
        .slice(0, 4)
        .map((group) => {
            return parseInt(group, 16).toString(16);
        })
        .join(':');
};

// Allows so many requests of a key to be answered at the same time
export class Turnstile {
    private readonly inside = new Map<string, number>();

    private readonly limit: number;

    public constructor(limit: number) {
        this.limit = limit;
    }

    // returns what to call when the request is over
    public readonly enter = (key: string) => {
        const count = this.inside.get(key) ?? 0;
        if (count >= this.limit) {
            throw new HTTPError(429, 'Too many requests at once. Try again.');
        }
        this.inside.set(key, count + 1);
        return () => {
            const left = (this.inside.get(key) ?? 1) - 1;
            if (left === 0) {
                this.inside.delete(key);
            } else {
                this.inside.set(key, left);
            }
        };
    };
}

// Does so many things at the same time, and the rest in the order they came
export class Queue {
    private free: number;

    private readonly waiting: Array<() => void> = [];

    public constructor(limit: number) {
        this.free = limit;
    }

    public readonly run = async <T>(action: () => Promise<T>) => {
        if (this.free > 0) {
            this.free -= 1;
        } else {
            await new Promise<void>((resolve) => {
                this.waiting.push(resolve);
            });
        }
        try {
            return await action();
        } finally {
            const next = this.waiting.shift();
            if (next === undefined) {
                this.free += 1;
            } else {
                next();
            }
        }
    };
}

// Allows so many uses of a key in each window of time. The counts are in
// memory, so they start over when the server does
export class RateLimiter {
    private readonly limit: number;

    private nextSweep = 0;

    private readonly uses = new Map<string, { count: number; until: number }>();

    private readonly windowMS: number;

    public constructor(limit: number, windowMS: number) {
        this.limit = limit;
        this.windowMS = windowMS;
    }

    public readonly use = (key: string, now = Date.now()) => {
        // expired keys are dropped so the map cannot grow forever, and only
        // once in a while because that looks at all of them
        if (now >= this.nextSweep) {
            this.nextSweep = now + this.windowMS;
            this.uses.forEach((value, other) => {
                if (value.until <= now) {
                    this.uses.delete(other);
                }
            });
        }
        const current = this.uses.get(key);
        if (current === undefined || current.until <= now) {
            this.uses.set(key, { count: 1, until: now + this.windowMS });
            return;
        }
        current.count += 1;
        if (current.count > this.limit) {
            throw new HTTPError(429, 'Too many tries. Try again later.');
        }
    };
}
