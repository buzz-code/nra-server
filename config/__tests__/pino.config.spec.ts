import { Writable } from 'stream';
import { IncomingMessage, ServerResponse } from 'http';
import { Socket } from 'net';
import pinoHttp from 'pino-http';
import { getPinoConfig, redactUrlSecrets } from '../pino.config';

describe('pino config', () => {
  it('redacts the yemot secret in handle-call urls', () => {
    expect(redactUrlSecrets('/yemot/handle-call/abc123?ApiDID=1')).toBe('/yemot/handle-call/[REDACTED]?ApiDID=1');
    expect(redactUrlSecrets('/student')).toBe('/student');
    expect(redactUrlSecrets(undefined)).toBeUndefined();
  });

  it('does not log auth cookies, authorization headers or the yemot secret', (done) => {
    const lines: string[] = [];
    const stream = new Writable({
      write(chunk, _enc, cb) {
        lines.push(chunk.toString());
        cb();
      },
    });
    const { pinoHttp: opts } = getPinoConfig(false) as any;
    const logger = pinoHttp({ ...opts, quietReqLogger: false }, stream);

    const req = new IncomingMessage(new Socket());
    req.method = 'GET';
    req.url = '/yemot/handle-call/supersecret';
    req.headers = {
      cookie: 'Authentication=eyJhbGciOi.payload.sig',
      authorization: 'Bearer mcp-token',
      'x-webhook-secret': 'whsec-value',
      'user-agent': 'jest',
    };
    const res = new ServerResponse(req);
    logger(req, res);
    res.end();
    res.emit('finish');

    setImmediate(() => {
      const out = lines.join('\n');
      expect(out).toContain('/yemot/handle-call/[REDACTED]');
      expect(out).toContain('jest');
      expect(out).not.toContain('supersecret');
      expect(out).not.toContain('eyJhbGciOi');
      expect(out).not.toContain('mcp-token');
      expect(out).not.toContain('whsec-value');
      done();
    });
  });
});
