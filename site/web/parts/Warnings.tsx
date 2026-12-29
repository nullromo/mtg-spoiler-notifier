import type { Warning } from './cardWarnings.ts';

export const Warnings = ({ warnings }: { warnings: Warning[] }) => {
    return warnings.map(({ detail, kind, text }) => {
        return (
            <span className={`chip chip-${kind}`} key={text} title={detail}>
                {text}
            </span>
        );
    });
};
