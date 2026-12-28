type Node = {
    children?: Node[];
    data?: { hProperties: Record<string, string> };
    type: string;
    url?: string;
    value?: string;
};

const LINK = /\[\[([^[\]]+)\]\]/g;

const cardURL = (name: string) => {
    const query = `!"${name.trim().replaceAll('"', '')}"`;
    return `https://scryfall.com/search?q=${encodeURIComponent(query)}`;
};

const splitText = (text: string): Node[] => {
    // the text between links and the names in them take turns
    return text
        .split(LINK)
        .map((value, index): Node => {
            return index % 2 === 0
                ? { type: 'text', value }
                : {
                      children: [{ type: 'text', value }],
                      // the picture that is shown beside the mouse
                      data: { hProperties: { 'data-card': value.trim() } },
                      type: 'link',
                      url: cardURL(value),
                  };
        })
        .filter((node) => {
            return node.value !== '';
        });
};

const linkCards = (node: Node) => {
    // a link cannot be inside of another one
    if (node.type === 'link' || node.type === 'linkReference') {
        return;
    }
    node.children = node.children?.flatMap((child) => {
        linkCards(child);
        return child.type === 'text' ? splitText(child.value ?? '') : [child];
    });
};

// Extends Markdown with [[Card Name]], which links to the card on Scryfall
export const cardLinks = () => {
    return linkCards;
};
