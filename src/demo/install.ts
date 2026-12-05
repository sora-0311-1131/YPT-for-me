import { handleDemoRequest } from "./router";

let installed = false;

/**
 * Routes every same-origin `/api/...` fetch to the in-browser demo API, so nothing the
 * visitor does ever reaches a server or database. Other requests pass through unchanged.
 */
export function installDemoFetch(): void {
  if (installed || typeof window === "undefined") return;
  const originalFetch = window.fetch.bind(window);

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const rawUrl =
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(rawUrl, window.location.origin);

    if (url.origin !== window.location.origin || !url.pathname.startsWith("/api/")) {
      return originalFetch(input, init);
    }

    const request = input instanceof Request ? new Request(input, init) : new Request(url, init);
    if (request.signal?.aborted) {
      throw new DOMException("The operation was aborted.", "AbortError");
    }
    return handleDemoRequest(request);
  };

  installed = true;
}
