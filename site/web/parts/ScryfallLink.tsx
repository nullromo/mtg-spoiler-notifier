// The way to a card's page on Scryfall. It looks like the one in the notifier's
// e-mails
export const ScryfallLink = ({ url }: { url: string }) => {
    return (
        <a className='scryfall' href={url} rel='noreferrer' target='_blank'>
            <img alt='' src='/scryfall.png' />
            Scryfall
        </a>
    );
};
