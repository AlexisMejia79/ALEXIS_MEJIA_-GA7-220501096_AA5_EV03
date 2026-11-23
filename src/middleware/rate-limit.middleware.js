function createRateLimit({ limit, windowMs }) {
  const clients = new Map();
  let requestsSinceCleanup = 0;

  return function rateLimit(req, res, next) {
    const now = Date.now();
    const clientId = req.ip;
    let client = clients.get(clientId);

    if (!client || client.resetAt <= now) {
      client = { count: 0, resetAt: now + windowMs };
      clients.set(clientId, client);
    }

    client.count += 1;
    requestsSinceCleanup += 1;

    if (requestsSinceCleanup >= 1000 || clients.size > 10000) {
      requestsSinceCleanup = 0;

      for (const [id, entry] of clients) {
        if (entry.resetAt <= now) {
          clients.delete(id);
        }
      }
    }

    if (client.count > limit) {
      res.set('Retry-After', String(Math.ceil((client.resetAt - now) / 1000)));
      return res.status(429).json({
        error: { message: 'Demasiados intentos. Espera un momento y vuelve a intentar.' }
      });
    }

    return next();
  };
}

module.exports = createRateLimit;
