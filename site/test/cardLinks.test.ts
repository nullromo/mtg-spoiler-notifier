import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import Markdown from 'react-markdown';
import { cardLinks } from '../web/parts/cardLinks.ts';

const render = (text: string) => {
    return renderToStaticMarkup(
        createElement(Markdown, { remarkPlugins: [cardLinks] }, text),
    );
};

// the picture beside the mouse goes by the name in the attribute
const link = (query: string, name: string) => {
    return `<a href="https://scryfall.com/search?q=!%22${query}%22" data-card="${name}">${name}</a>`;
};

describe('card links in primers', () => {
    test('a name in double brackets links to the card', () => {
        assert.equal(
            render('- [[Sol Ring]] + **[[Fire // Ice]]**, twice'),
            `<ul>\n<li>${link('Sol%20Ring', 'Sol Ring')} + <strong>${link(
                'Fire%20%2F%2F%20Ice',
                'Fire // Ice',
            )}</strong>, twice</li>\n</ul>`,
        );
    });

    test('a name cannot add anything else to the page', () => {
        assert.equal(
            render('[[a" onclick="x&b]]'),
            `<p>${link(
                'a%20onclick%3Dx%26b',
                'a&quot; onclick=&quot;x&amp;b',
            )}</p>`,
        );
    });

    test('code, other links, and lone brackets stay as they are', () => {
        assert.equal(render('`[[A]]`'), '<p><code>[[A]]</code></p>');
        assert.equal(
            render('[see [[A]]](https://example.com)'),
            '<p><a href="https://example.com">see [[A]]</a></p>',
        );
        assert.equal(render('[[A] and [[]]'), '<p>[[A] and [[]]</p>');
    });
});
