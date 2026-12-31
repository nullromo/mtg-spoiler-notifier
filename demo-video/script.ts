// Everything the narrator says. A passage is recorded in one go, because short
// lines sound flat when they are recorded alone, and is then cut into its
// lines so that each one can wait for the screen.
//
// In a caption, "|" starts a new line, and words between asterisks stand out.
// Each word of a caption shows up with the word at the same place in what is
// said. A caption can leave out the end of its line.
export const PASSAGES = [
    {
        id: 'open',
        lines: [
            {
                caption: '*Check it out,*',
                id: 'hook',
                say: 'Check it out: Spoiler Pile dot com!',
            },
        ],
    },
    {
        id: 'inbox',
        lines: [
            {
                caption:
                    'When new cards|get spoiled,|they show up|in your *inbox.*',
                id: 'inbox',
                say: 'When new cards get spoiled, they show up in your inbox.',
            },
            {
                caption: 'See something|you like?',
                id: 'like',
                say: 'See something you like?',
            },
            {
                caption: '*Select* your decks|that want *that card.*',
                id: 'select',
                say: 'Select your decks that want that card.',
            },
            {
                caption: 'Not feeling it?',
                id: 'feeling',
                say: 'Not feeling it?',
            },
            { caption: '*Dismiss,*', id: 'dismiss1', say: 'Dismiss,' },
            { caption: '*dismiss,*', id: 'dismiss2', say: 'dismiss,' },
            { caption: '*next!*', id: 'next', say: 'next!' },
        ],
    },
    {
        id: 'deck',
        lines: [
            {
                caption: 'Now open up your deck.',
                id: 'open',
                say: 'Now open up your deck.',
            },
            {
                caption:
                    'Everything you picked|is *right there,* waiting for you.',
                id: 'waiting',
                say: 'Everything you picked is right there, waiting for you.',
            },
            { caption: '*Drag* it in.', id: 'drag', say: 'Drag it in.' },
            { caption: 'Hit *save.*', id: 'save', say: 'Hit save.' },
            {
                caption: "And you're *done.*",
                id: 'done',
                say: "And you're done.",
            },
        ],
    },
    {
        id: 'decks',
        lines: [
            {
                caption: 'And all your decks|live in *one place.*',
                id: 'place',
                say: 'And all your decks live in one place.',
            },
            { caption: '*Lists.*', id: 'lists', say: 'Lists.' },
            {
                caption: '*Full card images.*',
                id: 'images',
                say: 'Full card images.',
            },
            { caption: '*Notes.*', id: 'notes', say: 'Notes.' },
            {
                caption: 'Even *primers.*',
                id: 'primers',
                say: 'Even primers.',
            },
        ],
    },
    {
        id: 'close',
        lines: [
            {
                caption:
                    'So stop losing track of spoilers,|and start *piling them up.*',
                id: 'piling',
                say: 'So stop losing track of spoilers, and start piling them up.',
            },
            { caption: '', id: 'name', say: 'Spoiler Pile dot com.' },
            { caption: '', id: 'go', say: 'Go check it out!' },
        ],
    },
] as const;

export type LineID = (typeof PASSAGES)[number]['lines'][number]['id'];

type Line = { caption: string; id: LineID; say: string };

export const LINES: Line[] = PASSAGES.flatMap((passage): Line[] => {
    return [...passage.lines];
});

export type CaptionWord = { row: number; strong: boolean; text: string };

export const captionWords = (caption: string): CaptionWord[] => {
    let strong = false;
    return caption.split('|').flatMap((row, index) => {
        return row
            .split(' ')
            .filter((word) => {
                return word !== '';
            })
            .map((word) => {
                strong ||= word.startsWith('*');
                const found = {
                    row: index,
                    strong,
                    text: word.replaceAll('*', ''),
                };
                strong &&= !word.endsWith('*');
                return found;
            });
    });
};
