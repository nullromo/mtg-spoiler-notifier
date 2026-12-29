// Touch screens scroll the part below the menu, and others scroll the whole page.
// On wide screens, the parts of a deck scroll separately. Anything that does not
// scroll stays at zero
const scrollers = () => {
    return [
        document.documentElement,
        ...document.querySelectorAll('.screen, .pane'),
    ];
};

export const scrolledTo = () => {
    return Math.max(
        ...scrollers().map((element) => {
            return element.scrollTop;
        }),
    );
};

export const scrollTo = (top: number) => {
    scrollers().forEach((element) => {
        element.scrollTop = top;
    });
};
