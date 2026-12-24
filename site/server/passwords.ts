import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

const COST = 32768;
const BLOCK_SIZE = 8;
const PARALLELIZATION = 3;
const KEY_LENGTH = 32;

const derive = (
    password: string,
    salt: Buffer,
    cost: number,
    blockSize: number,
    parallelization: number,
) => {
    return new Promise<Buffer>((resolve, reject) => {
        scrypt(
            password.normalize('NFKC'),
            salt,
            KEY_LENGTH,
            {
                N: cost,
                maxmem: 256 * cost * blockSize,
                p: parallelization,
                r: blockSize,
            },
            (error, key) => {
                if (error === null) {
                    resolve(key);
                } else {
                    reject(error);
                }
            },
        );
    });
};

// the settings are stored with the hash, so changing them does not lock out
// anybody whose password was hashed with the earlier ones
export const hashPassword = async (password: string) => {
    const salt = randomBytes(16);
    const key = await derive(password, salt, COST, BLOCK_SIZE, PARALLELIZATION);
    return [
        'scrypt',
        COST,
        BLOCK_SIZE,
        PARALLELIZATION,
        salt.toString('base64'),
        key.toString('base64'),
    ].join('$');
};

export const verifyPassword = async (password: string, hash: string) => {
    const [scheme, cost, blockSize, parallelization, salt, key] =
        hash.split('$');
    if (scheme !== 'scrypt' || salt === undefined || key === undefined) {
        return false;
    }
    const expected = Buffer.from(key, 'base64');
    const actual = await derive(
        password,
        Buffer.from(salt, 'base64'),
        Number(cost),
        Number(blockSize),
        Number(parallelization),
    );
    return (
        expected.length === actual.length && timingSafeEqual(expected, actual)
    );
};
