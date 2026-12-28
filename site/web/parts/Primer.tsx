import Markdown from 'react-markdown';
import { cardLinks } from './cardLinks.ts';

export const Primer = ({ text }: { text: string }) => {
    return (
        <article>
            <Markdown remarkPlugins={[cardLinks]}>{text}</Markdown>
        </article>
    );
};
