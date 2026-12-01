import { env } from '../config/env.js';

// Lets websites listed in CORS_ORIGINS call the API from the browser (e.g. a lead form on
// https://yoursite.com). Other websites are blocked by the browser. Server-to-server calls
// and tools like curl/Postman don't use CORS and are unaffected.
//
// Written by hand instead of the `cors` package because we only need these few lines.
export function cors(req, res, next) {
  const origin = req.headers.origin;

  if (origin && env.corsOrigins.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-API-Key');
    res.setHeader('Access-Control-Max-Age', '600'); // browser may cache the preflight for 10 min
  }
  // Responses differ per Origin, so caches must not share them across origins.
  res.setHeader('Vary', 'Origin');

  // Preflight: the browser asks "may I?" before the real request. Answer and stop here.
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
}
