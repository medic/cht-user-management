import { expect } from 'chai';
import { AxiosError } from 'axios';
import Fastify from 'fastify';

import { captureLogger } from '../mocks';

const PASSWORD = 'S3cretPassw0rd!';
const SECRETS = [PASSWORD, 'BEARER_TOKEN_VALUE', 'COOKIE_VALUE', 'ACCESS_TOKEN_VALUE', 'CLIENT_SECRET_VALUE'];

const expectNoSecrets = (output: string) => {
  for (const secret of SECRETS) {
    expect(output).to.not.include(secret);
  }
};

const createAxiosError = () => new AxiosError(
  'self-signed certificate',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  {
    url: 'https://foo.com/_session',
    method: 'post',
    auth: { username: 'owlb', password: PASSWORD },
    data: JSON.stringify({ name: 'owlb', password: PASSWORD }),
    headers: { Authorization: 'Bearer BEARER_TOKEN_VALUE', Cookie: 'AuthSession=COOKIE_VALUE' } as any,
  },
);

describe('lib/logger', () => {
  it('logs errors through the safe serializer', () => {
    const { logger, output } = captureLogger();

    logger.error({ err: createAxiosError() }, 'request failed');

    const entry = JSON.parse(output());
    expect(entry.msg).to.eq('request failed');
    expect(entry.err).to.include({ type: 'AxiosError', code: 'DEPTH_ZERO_SELF_SIGNED_CERT', url: 'https://foo.com/_session' });
    expect(entry.err.config).to.be.undefined;
    expectNoSecrets(output());
  });

  it('redacts credentials under well-known keys', () => {
    const { logger, output } = captureLogger();

    logger.info({
      password: PASSWORD,
      user: { username: 'owlb', password: PASSWORD },
      request: { headers: { Authorization: 'Bearer BEARER_TOKEN_VALUE', cookie: 'AuthSession=COOKIE_VALUE' } },
      response: { access_token: 'ACCESS_TOKEN_VALUE' },
      tokenRequest: { client_id: 'cht', client_secret: 'CLIENT_SECRET_VALUE' },
    }, 'details');

    const entry = JSON.parse(output());
    expect(entry.password).to.eq('*******');
    expect(entry.user).to.deep.eq({ username: 'owlb', password: '*******' });
    expect(entry.request.headers).to.deep.eq({ Authorization: '*******', cookie: '*******' });
    expect(entry.response.access_token).to.eq('*******');
    expect(entry.tokenRequest).to.deep.eq({ client_id: 'cht', client_secret: '*******' });
    expectNoSecrets(output());
  });

  it('keeps credentials out of the fastify request log', async () => {
    const { logger, output } = captureLogger();
    const fastify = Fastify({ logger });
    fastify.get('/fails', async () => {
      throw createAxiosError();
    });

    const resp = await fastify.inject({ method: 'GET', url: '/fails' });

    expect(resp.statusCode).to.eq(500);
    expect(output()).to.include('DEPTH_ZERO_SELF_SIGNED_CERT');
    expectNoSecrets(output());
    await fastify.close();
  });

  describe('LOG_LEVEL', () => {
    const originalLevel = process.env.LOG_LEVEL;
    afterEach(() => {
      if (originalLevel === undefined) {
        delete process.env.LOG_LEVEL;
      } else {
        process.env.LOG_LEVEL = originalLevel;
      }
    });

    it('falls back to info and warns when invalid', () => {
      process.env.LOG_LEVEL = 'verbose';
      const { logger, output } = captureLogger();

      expect(logger.level).to.eq('info');
      const entry = JSON.parse(output());
      expect(entry.level).to.eq(40);
      expect(entry.msg).to.eq('invalid LOG_LEVEL, falling back to info');
      expect(entry.logLevel).to.eq('verbose');
    });

    it('writes nothing when set to silent', () => {
      process.env.LOG_LEVEL = 'silent';
      const { logger, output } = captureLogger();
      expect(logger.level).to.eq('silent');
      logger.info('should not be logged');
      expect(output()).to.eq('');
    });
  });
});
