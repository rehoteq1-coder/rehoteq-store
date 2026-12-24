// Routes /store/<handle> (and /store) to the vendor storefront page while
// keeping the visitor's URL intact, so the store page can read the vendor
// handle from the path. Every other path is served by the static assets
// layer, with the SPA fallback for unknown paths. The store page lives at
// store/index.html; fetching /store/ serves it directly without the
// .html-stripping redirect the assets layer applies to .html paths.
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/store' || url.pathname.startsWith('/store/')) {
      return env.ASSETS.fetch(new Request(new URL('/store/', url.origin)));
    }
    return env.ASSETS.fetch(request);
  }
};
