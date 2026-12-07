// Validates parts of the request against Zod schemas.
//
//   router.post('/', validate({ body: createLeadSchema }), controller.create);
//
// Parsed (and transformed) values are put on req.validated.body / .query / .params.
// req.body is also replaced, since it is the common case. Express 5 makes req.query
// read-only, so read query values from req.validated.query.
// On failure a ZodError is thrown and turned into a 400 by the error middleware.

// Query keys added by the hosting platform, not by the caller, removed before validation.
// On Vercel (src/vercel.js) that's "path": the rewrite /api/:path* -> /api adds it.
let ignoredQueryKeys = [];
export function ignoreQueryKeys(keys) {
  ignoredQueryKeys = keys;
}

function withoutIgnoredKeys(query) {
  if (!ignoredQueryKeys.some((key) => key in query)) return query;
  const copy = { ...query };
  for (const key of ignoredQueryKeys) delete copy[key];
  return copy;
}

export function validate(schemas) {
  return (req, res, next) => {
    req.validated = {};
    for (const part of ['params', 'query', 'body']) {
      if (schemas[part]) {
        const value = req[part] ?? {};
        req.validated[part] = schemas[part].parse(part === 'query' ? withoutIgnoredKeys(value) : value);
      }
    }
    if (req.validated.body) {
      req.body = req.validated.body;
    }
    next();
  };
}
