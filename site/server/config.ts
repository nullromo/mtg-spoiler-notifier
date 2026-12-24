export type Config = {
    databaseURL: string;
    // the secret that the notifier sends with every delivery. With none set,
    // deliveries are refused
    deliveryToken: string | null;
    mailFrom: string;
    port: number;
    // where people reach the site, with no slash at the end
    publicURL: string;
    // with none set, mail is written to the log instead of being sent
    smtpURL: string | null;
};

const optional = (value: string | undefined) => {
    return value === undefined || value.trim() === '' ? null : value.trim();
};

export const readConfig = (env: NodeJS.ProcessEnv): Config => {
    const required = (name: string) => {
        const value = optional(env[name]);
        if (value === null) {
            throw new Error(`${name} must be set.`);
        }
        return value;
    };
    return {
        databaseURL: required('DATABASE_URL'),
        deliveryToken: optional(env.DELIVERY_TOKEN),
        mailFrom: optional(env.MAIL_FROM) ?? 'spoilers@localhost',
        port: Number(optional(env.PORT) ?? 4010),
        publicURL: required('PUBLIC_URL').replace(/\/+$/, ''),
        smtpURL: optional(env.SMTP_URL),
    };
};
