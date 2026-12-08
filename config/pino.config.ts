import pino from 'pino';
import { Params } from 'nestjs-pino';

const pinoLocalTransport = {
    target: 'pino-pretty',
    options: {
        colorize: true,
        ignore: 'pid,hostname',
    },
};

// Yemot webhook URLs carry a per-user secret in the path (/yemot/handle-call/:secret).
export const redactUrlSecrets = (url?: string) =>
    url?.replace(/(\/handle-call\/)[^/?]+/, '$1[REDACTED]');

export const getPinoConfig = (isDevelopment: boolean): Params => ({
    pinoHttp: {
        timestamp: pino.stdTimeFunctions.isoTime,
        transport: isDevelopment ? pinoLocalTransport : undefined,
        genReqId: (req) => req.id,
        quietReqLogger: true,
        redact: {
            paths: [
                'req.headers.cookie',
                'req.headers.authorization',
                'req.headers["x-webhook-secret"]',
                'res.headers["set-cookie"]',
            ],
            censor: '[REDACTED]',
        },
        serializers: {
            req: (req) => ({ ...req, url: redactUrlSecrets(req.url) }),
        },
        customLogLevel: (req, res, err) => {
            if (err || res.statusCode >= 500) return 'error';
            if (res.statusCode >= 400) return 'warn';
            return 'info';
        },
    },
});
