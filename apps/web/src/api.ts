export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

let accessToken: string | null = null;

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

export function getAccessToken(): string | null {
  return accessToken;
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
  retryOn401 = true,
): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !headers.has('content-type')) {
    headers.set('content-type', 'application/json');
  }
  if (accessToken) {
    headers.set('authorization', `Bearer ${accessToken}`);
  }

  const res = await fetch(path, {
    ...options,
    headers,
    credentials: 'include',
  });

  if (res.status === 401 && retryOn401 && !path.startsWith('/auth/')) {
    const refreshRes = await fetch('/auth/refresh', {
      method: 'POST',
      credentials: 'include',
    });
    if (refreshRes.ok) {
      const refreshed = (await refreshRes.json()) as { accessToken: string };
      accessToken = refreshed.accessToken;
      return apiRequest<T>(path, options, false);
    }
    accessToken = null;
  }

  if (!res.ok) {
    let code = 'REQUEST_FAILED';
    let message = `Request failed (${res.status})`;
    try {
      const errBody = (await res.json()) as { error?: { code?: string; message?: string } };
      if (errBody.error?.code) code = errBody.error.code;
      if (errBody.error?.message) message = errBody.error.message;
    } catch {
      // Non-JSON error
    }
    throw new ApiClientError(res.status, code, message);
  }

  return (await res.json()) as T;
}
