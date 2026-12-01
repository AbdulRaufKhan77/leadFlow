// Validates parts of the request against Zod schemas.
//
//   router.post('/', validate({ body: createLeadSchema }), controller.create);
//
// Parsed (and transformed) values are put on req.validated.body / .query / .params.
// req.body is also replaced, since it is the common case. Express 5 makes req.query
// read-only, so read query values from req.validated.query.
// On failure a ZodError is thrown and turned into a 400 by the error middleware.
export function validate(schemas) {
  return (req, res, next) => {
    req.validated = {};
    for (const part of ['params', 'query', 'body']) {
      if (schemas[part]) {
        req.validated[part] = schemas[part].parse(req[part] ?? {});
      }
    }
    if (req.validated.body) {
      req.body = req.validated.body;
    }
    next();
  };
}
