import { expect } from 'chai';
import { AxiosError } from 'axios';

import { redactUrl, safeError, safeErrSerializer } from '../../src/lib/safe-error';

const SECRETS = ['S3cretPassw0rd!', 'BEARER_TOKEN_VALUE', 'COOKIE_VALUE', 'dGVzdHVzZXI6UzNjcmV0UGFzc3cwcmQh'];

const createAxiosError = (url = 'https://owl.com/_session') => {
  const cause: any = new Error('self-signed certificate');
  cause.code = 'DEPTH_ZERO_SELF_SIGNED_CERT';
  const error = new AxiosError(
    'self-signed certificate',
    'DEPTH_ZERO_SELF_SIGNED_CERT',
    {
      url,
      method: 'post',
      auth: { username: 'owlb', password: 'S3cretPassw0rd!' },
      data: '{"name":"owlb","password":"S3cretPassw0rd!"}',
      headers: {
        Authorization: 'Bearer BEARER_TOKEN_VALUE',
        Cookie: 'AuthSession=COOKIE_VALUE',
      } as any,
    },
    {
      _header: 'POST /_session HTTP/1.1\r\nAuthorization: Basic dGVzdHVzZXI6UzNjcmV0UGFzc3cwcmQh\r\n',
      _currentUrl: 'https://owlb:S3cretPassw0rd!@foo.com/_session',
    },
  );
  error.cause = cause;
  return error;
};

const expectNoSecrets = (output: string) => {
  for (const secret of SECRETS) {
    expect(output).to.not.include(secret);
  }
};

describe('lib/safe-error.ts', () => {
  describe('safeError', () => {
    it('keeps diagnostic fields and drops credentials from an axios error', () => {
      const summary = safeError(createAxiosError());

      expect(summary).to.deep.eq({
        name: 'AxiosError',
        message: 'self-signed certificate',
        code: 'DEPTH_ZERO_SELF_SIGNED_CERT',
        status: undefined,
        method: 'post',
        url: 'https://owl.com/_session',
      });
      expectNoSecrets(JSON.stringify(summary));
    });

    it('includes the response status', () => {
      const error = createAxiosError();
      error.response = { status: 403 } as any;
      expect(safeError(error).status).to.eq(403);
    });

    it('falls back to the code on the cause', () => {
      const error: any = new TypeError('fetch failed');
      error.cause = { code: 'ECONNRESET' };
      expect(safeError(error)).to.include({ name: 'TypeError', code: 'ECONNRESET' });
    });

    it('strips credentials embedded in the url', () => {
      const summary = safeError(createAxiosError('https://owlb:S3cretPassw0rd!@owl.com/_session'));
      expect(summary.url).to.eq('https://owl.com/_session');
    });

    it('keeps relative urls', () => {
      expect(safeError(createAxiosError('api/v1/settings')).url).to.eq('api/v1/settings');
    });

    it('handles values that are not errors', () => {
      expect(safeError('boom')).to.deep.eq({ message: 'boom' });
      expect(safeError(undefined)).to.deep.eq({ message: 'undefined' });
    });
  });

  describe('safeErrSerializer', () => {
    it('keeps the type and stack', () => {
      const error = createAxiosError();
      const serialized = safeErrSerializer(error);
      expect(serialized).to.include({ type: 'AxiosError', stack: error.stack, code: 'DEPTH_ZERO_SELF_SIGNED_CERT' });
      expectNoSecrets(JSON.stringify(serialized));
    });
  });

  describe('redactUrl', () => {
    it('drops query string, fragment and credentials', () => {
      expect(redactUrl('https://user:pass@cht.example.com/oidc/get_token?code=SECRET&state=s1#frag'))
        .to.eq('https://cht.example.com/oidc/get_token');
    });

    it('keeps origin and path unchanged', () => {
      expect(redactUrl('http://cht.example.com:5988/medic/login')).to.eq('http://cht.example.com:5988/medic/login');
    });

    it('returns a placeholder for an invalid url', () => {
      expect(redactUrl('not a url?code=SECRET')).to.eq('<invalid-url>');
    });
  });
});
