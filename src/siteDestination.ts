import axios from 'axios';
import type { DestinationId } from './deliveryLedger';

// The site is one more destination in the ledger. It stores each card once and
// puts it in the inbox of everybody who has an account there
export const SITE_ID: DestinationId = 'site';

const TIMEOUT_MS = 30 * 1000;

export type SiteSettings = { token: string; url: string };

// Where the site is, or null when there is no site to deliver to. Half of
// the settings is an error rather than "no site": without the destination, new
// cards would be recorded as known without being owed to the site, and nothing
// would ever send them there
export const readSiteSettings = (
    env: Record<string, string | undefined>,
): SiteSettings | null => {
    const url = env.SITE_URL ?? '';
    const token = env.SECRET_SITE_TOKEN ?? '';
    if (url === '' && token === '') {
        return null;
    }
    if (url === '' || token === '') {
        throw new Error(
            'SITE_URL and SECRET_SITE_TOKEN have to be set together. Refusing to run: cards found without both of them would not reach the site.',
        );
    }
    return { token, url: url.replace(/\/+$/, '') };
};

// Gives the site one card, exactly as Scryfall describes it
export const sendToSite = async (
    settings: SiteSettings,
    name: string,
    source: unknown,
) => {
    const response: { data: unknown } = await axios.post(
        `${settings.url}/api/deliveries`,
        { card: source, name },
        {
            headers: { Authorization: `Bearer ${settings.token}` },
            timeout: TIMEOUT_MS,
        },
    );
    // An answer is not enough to call the card delivered. A proxy, a parked
    // domain, or a redirect can answer every request with a page that has a
    // successful status code, so the site repeats the name that it stored
    const { stored } = (response.data ?? {}) as { stored?: unknown };
    if (stored !== name) {
        throw new Error(
            `The site answered without confirming that it stored "${name}".`,
        );
    }
};
