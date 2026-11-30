export type JsonBodyResult<T> =
  | { ok: true; value: T }
  | { ok: false; status: 400 | 413; error: string };

/**
 * Reads a JSON request body with an explicit byte ceiling. The stream is
 * cancelled as soon as the limit is crossed so oversized payloads are not
 * fully buffered before rejection (BUG-016).
 */
export async function readBoundedJson<T = unknown>(request: Request, maxBytes: number): Promise<JsonBodyResult<T>> {
  const declaredLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    return { ok: false, status: 413, error: `Request body is larger than ${maxBytes} bytes` };
  }

  if (!request.body) return { ok: false, status: 400, error: "A JSON request body is required" };

  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, status: 413, error: `Request body is larger than ${maxBytes} bytes` };
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
  } catch {
    await reader.cancel().catch(() => undefined);
    return { ok: false, status: 400, error: "Could not read the request body" };
  }

  try {
    return { ok: true, value: JSON.parse(text) as T };
  } catch {
    return { ok: false, status: 400, error: "Invalid JSON body" };
  }
}
