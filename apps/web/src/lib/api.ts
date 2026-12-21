import type { ApiErrorBody } from '@sticker/shared';

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: ApiErrorBody['details'],
  ) {
    super(message);
  }
  /** Map of field path -> message for 422 validation errors. */
  get fields(): Record<string, string> {
    const list = (this.details as { fields?: { path: string; message: string }[] } | undefined)?.fields ?? [];
    return Object.fromEntries(list.map((f) => [f.path, f.message]));
  }
}

async function request<T>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  const h: Record<string, string> = { 'X-Requested-With': 'sticker-web', ...headers }; // CSRF header the API requires
  let payload: BodyInit | undefined;
  if (body instanceof FormData)
    payload = body; // browser sets the multipart boundary
  else if (body !== undefined) {
    h['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, { method, headers: h, body: payload, credentials: 'include' });
  } catch {
    throw new ApiError(0, 'NETWORK', 'Cannot reach the server. Check your connection and try again.');
  }
  const json = (await res.json().catch(() => null)) as { success: boolean; data?: T; error?: ApiErrorBody } | null;
  if (!res.ok || !json?.success)
    throw new ApiError(res.status, json?.error?.code ?? 'UNKNOWN', json?.error?.message ?? 'Something went wrong. Please try again.', json?.error?.details);
  return json.data as T;
}

export const api = {
  get: <T>(p: string) => request<T>('GET', p),
  post: <T>(p: string, b?: unknown, h?: Record<string, string>) => request<T>('POST', p, b ?? {}, h),
  patch: <T>(p: string, b?: unknown, h?: Record<string, string>) => request<T>('PATCH', p, b ?? {}, h),
  del: <T>(p: string, b?: unknown) => request<T>('DELETE', p, b),
  upload: <T>(p: string, f: FormData) => request<T>('POST', p, f),
};

export const errMessage = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');
export const qs = (o: Record<string, string | number | undefined | null>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
};
