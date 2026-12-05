/**
 * Response helpers for the in-browser demo API.
 * Uses `new Response(...)` instead of `Response.json()` so older iOS Safari works too.
 */
export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export function error(message: string, status: number): Response {
  return json({ error: message }, status);
}
