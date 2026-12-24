// Routes /store/<handle> (and /store) to the vendor storefront page while
// keeping the visitor's URL intact, so the store page can read the handle
// from the path. Every other path is served by the static assets layer,
// with the SPA fallback for unknown paths.
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/store' || url.pathname.startsWith('/store/')) {
      return env.ASSETS.fetch('/store.html');
    }
    return env.ASSETS.fetch(request);
  }
};
