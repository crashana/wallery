export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function messageFrom(status: number, body: unknown): string {
  if (body && typeof body === 'object' && 'error' in body && typeof body.error === 'string') return body.error;
  if (status === 413) return 'That file is larger than the server accepts.';
  return status >= 500 ? 'The server is not answering. Try again in a moment.' : `Request failed (${status}).`;
}

/** XMLHttpRequest because fetch still cannot report upload progress. */
export function sendFile<T>(path: string, field: string, file: File, onProgress: (sent: number) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('POST', `/api${path}`);
    request.responseType = 'json';
    request.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    request.onerror = () => reject(new ApiError(0, 'The connection was interrupted.'));
    request.onload = () => {
      const body: unknown = request.response;
      // A batch in which every file failed still comes back with one result per file.
      const itemised = !!body && typeof body === 'object' && 'failed' in body;
      if ((request.status >= 200 && request.status < 300) || itemised) resolve(body as T);
      else reject(new ApiError(request.status, messageFrom(request.status, body)));
    };
    const form = new FormData();
    form.append(field, file, file.name);
    request.send(form);
  });
}

export async function api<T>(path: string, options: { method?: string; body?: unknown } = {}): Promise<T> {
  const { method = 'GET', body } = options;
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      ...(body !== undefined && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
  } catch {
    throw new ApiError(0, 'Could not reach the server. Check your connection and try again.');
  }
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(response.status, messageFrom(response.status, data));
  return data as T;
}
