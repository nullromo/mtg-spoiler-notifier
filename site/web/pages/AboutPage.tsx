import { useTitle } from '../hooks.ts';

export const AboutPage = () => {
    useTitle('About');
    return (
        <main className='page narrow'>
            <h1>About</h1>
            <p>
                Spoilerpile is a place to review new Magic: The Gathering cards
                and keep decks.
            </p>
            {/* the wording is from the policy, which asks for this notice */}
            <p>
                Spoilerpile is unofficial Fan Content permitted under the{' '}
                <a href='https://company.wizards.com/en/legal/fancontentpolicy'>
                    Fan Content Policy
                </a>
                . Not approved/endorsed by Wizards. Portions of the materials
                used are property of Wizards of the Coast. ©Wizards of the Coast
                LLC.
            </p>
            <p>
                Card data and pictures are from{' '}
                <a href='https://scryfall.com'>Scryfall</a>, which is not
                affiliated with Spoilerpile.
            </p>
        </main>
    );
};
