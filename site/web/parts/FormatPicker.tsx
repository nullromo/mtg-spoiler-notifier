import type { Format } from '../../shared/formats.ts';
import { FORMATS, FORMAT_IDS } from '../../shared/formats.ts';

export const FormatPicker = ({
    format,
    onChange,
}: {
    format: Format | null;
    onChange: (format: Format | null) => void;
}) => {
    return (
        <label className='field'>
            <span>Format</span>
            <select
                onChange={(event) => {
                    onChange(
                        FORMAT_IDS.find((id) => {
                            return id === event.target.value;
                        }) ?? null,
                    );
                }}
                value={format ?? ''}
            >
                <option value=''>None</option>
                {FORMAT_IDS.map((id) => {
                    return (
                        <option key={id} value={id}>
                            {FORMATS[id]}
                        </option>
                    );
                })}
            </select>
        </label>
    );
};
