export type SafeError = {
  name?: string;
  message?: string;
  code?: string;
  status?: number;
  method?: string;
  url?: string;
};

export type SerializedSafeError = Omit<SafeError, 'message'> & {
  message: string;
  type: string;
  stack: string;
};

export function safeError(e: any): SafeError {
  if (!e || typeof e !== 'object') {
    return { message: String(e) };
  }

  return {
    name: e.name,
    message: e.message,
    code: e.code ?? e.cause?.code,
    status: e.response?.status,
    method: e.config?.method,
    url: stripUrlCredentials(e.config?.url),
  };
}

export function safeErrSerializer(e: any): SerializedSafeError {
  const safeErrorResult = safeError(e);
  return {
    ...safeErrorResult,
    type: e?.constructor?.name ?? typeof e,
    message: safeErrorResult.message ?? '',
    stack: e?.stack ?? '',
  };
}

// For absolute URLs that may carry secrets (e.g. OIDC redirects).
//only keeps the origin and path, drop query params and fragments, and strip any embedded credentials.
export function redactUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return '<invalid-url>';
  }
}

function stripUrlCredentials(url: unknown): string | undefined {
  if (typeof url !== 'string') {
    return undefined;
  }

  try {
    const parsed = new URL(url);
    parsed.username = '';
    parsed.password = '';
    return parsed.toString();
  } catch {
    return url;
  }
}
