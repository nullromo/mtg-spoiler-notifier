export class APIError extends Error {
    public readonly data: Record<string, unknown>;

    // 0 means that no answer came back at all
    public readonly status: number;

    public constructor(
        status: number,
        message: string,
        data: Record<string, unknown> = {},
    ) {
        super(message);
        this.data = data;
        this.status = status;
    }
}

export const api = async <T>(
    method: 'DELETE' | 'GET' | 'POST' | 'PUT',
    path: string,
    body?: unknown,
): Promise<T> => {
    let response: Response;
    try {
        response = await fetch(`/api${path}`, {
            body: body === undefined ? undefined : JSON.stringify(body),
            headers: { 'Content-Type': 'application/json' },
            method,
        });
    } catch {
        throw new APIError(0, 'The site could not be reached. Try again.');
    }
    const answer = (await response.json().catch(() => {
        return {};
    })) as Record<string, unknown>;
    if (!response.ok) {
        throw new APIError(
            response.status,
            typeof answer.error === 'string'
                ? answer.error
                : 'Something went wrong. Try again.',
            answer,
        );
    }
    return answer as T;
};

export const messageOf = (error: unknown) => {
    return error instanceof Error ? error.message : 'Something went wrong.';
};
