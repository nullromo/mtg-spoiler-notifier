import nodemailer from 'nodemailer';
import type { Config } from './config.ts';

export type Mail = { subject: string; text: string; to: string };

export type SendMail = (mail: Mail) => Promise<void>;

export const createMailer = (
    config: Pick<Config, 'mailFrom' | 'smtpURL'>,
): SendMail => {
    if (config.smtpURL === null) {
        return (mail) => {
            console.log(
                `SMTP_URL is not set, so this was not sent.\nTo: ${mail.to}\nSubject: ${mail.subject}\n\n${mail.text}`,
            );
            return Promise.resolve();
        };
    }
    const transport = nodemailer.createTransport(config.smtpURL);
    return async (mail) => {
        await transport.sendMail({
            from: config.mailFrom,
            subject: mail.subject,
            text: mail.text,
            // as an object, because text is read as a list of addresses
            to: { address: mail.to, name: '' },
        });
    };
};
