// Routes /store/<handle> (and /store) to the vendor storefront page while
// keeping the visitor's URL intact, so the store page can read the handle
// from the path. Every other path is served by the static assets layer,
// with the SPA fallback for unknown paths.
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const isStore = url.pathname === '/store' || url.pathname.startsWith('/store/');
    const target = new URL('/store.html', url.origin);
    const assetRequest = isStore ? new Request(target, request) : request;
    if (env && env.ASSETS && typeof env.ASSETS.fetch === 'function') {
      try {
        return await env.ASSETS.fetch(assetRequest);
      } catch (err) {
        return new Response('Store routing error: ' + (err && err.message ? err.message : String(err)), { status: 502 });
      }
    }
    return fetch(request);
  }
};
