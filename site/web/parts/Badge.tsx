// How many things are behind a link or a tab. Things that are waiting for
// somebody stand out, and others are only counted
export const Badge = ({
    count,
    waiting = false,
}: {
    count: number;
    waiting?: boolean;
}) => {
    return count === 0 ? null : (
        <span className={waiting ? 'badge badge-waiting' : 'badge'}>
            {count}
        </span>
    );
};
