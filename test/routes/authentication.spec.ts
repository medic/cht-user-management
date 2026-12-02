import { expect } from 'chai';
import { AxiosError } from 'axios';
import Fastify, { FastifyBaseLogger, FastifyInstance } from 'fastify';
import formbody from '@fastify/formbody';
import view from '@fastify/view';
import { Liquid } from 'liquidjs';
import sinon from 'sinon';

import authentication from '../../src/routes/authentication';
import ChtSession from '../../src/lib/cht-session';
import { AuthError } from '../../src/lib/authentication-error';
import { Config } from '../../src/config';
import { captureLogger } from '../mocks';

const PASSWORD = '0wlsPassw0rd!';

describe('routes/authentication login error logging', () => {
  let fastify: FastifyInstance;
  let createSessionStub: sinon.SinonStub;
  let logOutput: () => string;

  beforeEach(async () => {
    sinon.stub(Config, 'getDomains').returns([]);
    sinon.stub(Config, 'getAuthenticationInfo').returns({ friendly: 'Owl', domain: 'owl.com', useHttp: false });
    createSessionStub = sinon.stub(ChtSession, 'create');

    const { logger, output } = captureLogger();
    logOutput = output;

    fastify = Fastify({ logger: logger as FastifyBaseLogger });
    await fastify.register(formbody);
    await fastify.register(view, {
      engine: { liquid: new Liquid({ extname: '.liquid', root: 'src/liquid', dynamicPartials: true }) },
    });
    await fastify.register(authentication);
  });

  afterEach(async () => {
    sinon.restore();
    await fastify.close();
  });

  const login = () => fastify.inject({
    method: 'POST',
    url: '/authenticate',
    payload: { username: 'owlb', password: PASSWORD, domain: 'Owl' },
  });

  const loginErrorLogs = () => logOutput().trim().split('\n')
    .map(line => JSON.parse(line))
    .filter(entry => entry.msg === 'Login error');

  it('does not log credentials when login fails with an unexpected error', async () => {
    createSessionStub.rejects(new AxiosError(
      'self-signed certificate',
      'DEPTH_ZERO_SELF_SIGNED_CERT',
      {
        url: 'https://owlphilly.com/_session',
        method: 'post',
        auth: { username: 'owlb', password: PASSWORD },
        data: JSON.stringify({ name: 'owlb', password: PASSWORD }),
        headers: { Authorization: 'Basic dGVzdHVzZXI6UzNjcmV0UGFzc3cwcmQh' } as any,
      },
      { _currentUrl: `https://owlb:${PASSWORD}@owlphilly.com/_session` },
    ));

    const resp = await login();

    expect(resp.body).to.include('Unexpected error logging in');
    const [entry] = loginErrorLogs();
    expect(entry).to.include({ level: 50 });
    expect(entry.reqId).to.exist;
    expect(entry.err).to.include({ code: 'DEPTH_ZERO_SELF_SIGNED_CERT', url: 'https://owlphilly.com/_session' });
    expect(logOutput()).to.not.include(PASSWORD);
    expect(logOutput()).to.not.include('dGVzdHVzZXI6UzNjcmV0UGFzc3cwcmQh');
  });

  it('logs the message of an AuthError as a warning', async () => {
    createSessionStub.rejects(AuthError.INVALID_CREDENTIALS());

    const resp = await login();

    expect(resp.body).to.include('Invalid username or password');
    const [entry] = loginErrorLogs();
    expect(entry).to.include({ level: 40, reason: 'Invalid username or password' });
    expect(entry.err).to.be.undefined;
    expect(logOutput()).to.not.include(PASSWORD);
  });
});
