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
