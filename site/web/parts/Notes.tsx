import type { CSSProperties } from 'react';

// Every line is numbered, so that one that wraps does not look like several.
// The numbers are drawn by the styles, which keeps them out of copied text
const Lines = ({
    hidden = false,
    text,
}: {
    hidden?: boolean;
    text: string;
}) => {
    return (
        <ol aria-hidden={hidden} className='note-lines'>
            {text.split(/\r?\n/).map((line, index) => {
                return <li key={index}>{line}</li>;
            })}
        </ol>
    );
};

// room for the longest number
const gutter = (text: string) => {
    return {
        '--digits': String(text.split('\n').length).length,
    } as CSSProperties;
};

export const NotesText = ({ text }: { text: string }) => {
    return (
        <div className='notes-text' style={gutter(text)}>
            <Lines text={text} />
        </div>
    );
};

// The same lines are also behind the box, with only their numbers visible. They
// wrap exactly like the text in the box does, and give the box its height
export const NotesBox = ({
    onChange,
    text,
}: {
    onChange: (text: string) => void;
    text: string;
}) => {
    return (
        <div className='notes-box' style={gutter(text)}>
            <Lines hidden text={text} />
            <textarea
                aria-label='Notes'
                onChange={(event) => {
                    onChange(event.target.value);
                }}
                value={text}
            />
        </div>
    );
};
