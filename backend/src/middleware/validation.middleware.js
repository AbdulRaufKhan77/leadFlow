// Validates parts of the request against Zod schemas.
//
//   router.post('/', validate({ body: createLeadSchema }), controller.create);
//
// Parsed (and transformed) values are put on req.validated.body / .query / .params.
// req.body is also replaced, since it is the common case. Express 5 makes req.query
// read-only, so read query values from req.validated.query.
// On failure a ZodError is thrown and turned into a 400 by the error middleware.

// Vercel (vercel.json rewrites /api/:path* to one function) adds the matched part of the URL
// to the query: GET /api/dashboard/stats?days=7 arrives with ?path=dashboard/stats as well.
// That key isn't from the caller, so it is dropped before validation. Only when it is exactly
// the request's own path, so a real "path" value would still be checked (and rejected).
function withoutPlatformKeys(req, query) {
  if (typeof query.path !== 'string' && !Array.isArray(query.path)) return query;
  const pathname = req.originalUrl.split('?')[0];
  const added = [query.path].flat().join('/');
  if (pathname !== `/api/${added}`) return query;
  const { path, ...rest } = query;
  return rest;
}

export function validate(schemas) {
  return (req, res, next) => {
    req.validated = {};
    for (const part of ['params', 'query', 'body']) {
      if (schemas[part]) {
        const value = req[part] ?? {};
        req.validated[part] = schemas[part].parse(part === 'query' ? withoutPlatformKeys(req, value) : value);
      }
    }
    if (req.validated.body) {
      req.body = req.validated.body;
    }
    next();
  };
}
