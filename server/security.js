// Dependency-free hardening: security headers + in-memory rate limiting.
export function securityHeaders(_req, res, next) {
  res.set({
    'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Strict-Transport-Security': 'max-age=15552000; includeSubDomains', 'Cross-Origin-Resource-Policy': 'same-site',
  });
  res.removeHeader('X-Powered-By'); next();
}

export function rateLimit({ windowMs = 60_000, max = 120, message = 'Too many requests — slow down.' } = {}) {
  const hits = new Map();
  setInterval(() => { const t = Date.now(); for (const [k, v] of hits) if (v.reset < t) hits.delete(k); }, windowMs).unref();
  return (req, res, next) => {
    const key = req.ip; const t = Date.now(); let h = hits.get(key);
    if (!h || h.reset < t) { h = { n: 0, reset: t + windowMs }; hits.set(key, h); }
    if (++h.n > max) { res.set('Retry-After', Math.ceil((h.reset - t) / 1000)); return res.status(429).json({ success: false, error: message }); }
    next();
  };
}
