// Dates in the form that a date input uses, in the time zone of the browser

export const toDay = (iso: string) => {
    const date = new Date(iso);
    const part = (value: number) => {
        return String(value).padStart(2, '0');
    };
    return `${date.getFullYear()}-${part(date.getMonth() + 1)}-${part(date.getDate())}`;
};

export const today = () => {
    return toDay(new Date().toISOString());
};

export const startOfDay = (day: string) => {
    return day === '' ? '' : new Date(`${day}T00:00:00`).toISOString();
};
