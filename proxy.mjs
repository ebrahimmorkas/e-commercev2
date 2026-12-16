// Vercel Routing Middleware (wired in vercel.json -> "proxy"). Runs on every
// /api and /socket.io request before it is rewritten to the Render backend,
// and adds the shared secret the backend checks (backend/middlewares/
// requireTrustedProxy.js) - so the backend only serves requests that really
// came through this site, never a direct call with a forged X-Forwarded-Host.
//
// Set PROXY_SHARED_SECRET to the SAME long random value in the Vercel project
// settings (Environment Variables) and on Render.
//
// No imports on purpose (this repo has no root package.json): the response
// below is exactly what @vercel/functions' next({ request: { headers } })
// builds - continue to the normal routing (the vercel.json rewrite), with the
// original request headers plus the secret.
export default function proxy(request) {
  const secret = (process.env.PROXY_SHARED_SECRET || '').trim();
  if (!secret) {
    return new Response(null, { headers: { 'x-middleware-next': '1' } });
  }

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-proxy-secret', secret);

  const response = new Response(null, { headers: { 'x-middleware-next': '1' } });
  const names = [];
  for (const [name, value] of requestHeaders) {
    response.headers.set(`x-middleware-request-${name}`, value);
    names.push(name);
  }
  response.headers.set('x-middleware-override-headers', names.join(','));
  return response;
}
