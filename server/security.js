// Dependency-free hardening: security headers + in-memory rate limiting.
export function securityHeaders(_req, res, next) {
  res.set({
    'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Strict-Transport-Security': 'max-age=15552000; includeSubDomains', 'Cross-Origin-Resource-Policy': 'same-site',
  });
  res.removeHeader('X-Powered-By'); next();
}

/**
 * Fixed-window rate limiter.
 *  key: (req) => string. Defaults to the client IP. Use the signed-in uid for per-person limits: many people in
 *       Uganda share one public IP through their mobile carrier, so an IP-only limit can block innocent users.
 */
export function rateLimit({ windowMs = 60_000, max = 120, message = 'Too many requests — slow down.', key = (req) => req.ip } = {}) {
  const hits = new Map();
  setInterval(() => { const t = Date.now(); for (const [k, v] of hits) if (v.reset < t) hits.delete(k); }, windowMs).unref();
  return (req, res, next) => {
    const k = key(req) || req.ip; const t = Date.now(); let h = hits.get(k);
    if (!h || h.reset < t) { h = { n: 0, reset: t + windowMs }; hits.set(k, h); }
    if (++h.n > max) { res.set('Retry-After', Math.ceil((h.reset - t) / 1000)); return res.status(429).json({ success: false, error: message, message }); }
    next();
  };
}