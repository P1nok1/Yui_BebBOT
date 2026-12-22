export function requireAuth(req, res, next) {
  if (req.session && req.session.user) {
    res.locals.currentUser = req.session.user;
    return next();
  }
  if (req.path.startsWith('/api/')) {
    return res.status(401).json({ ok: false, error: 'Unauthorized' });
  }
  return res.redirect('/auth/login');
}

export function requireAdmin(req, res, next) {
  if (req.session?.user && req.session.user.role === 'admin') {
    return next();
  }
  if (req.headers.accept && req.headers.accept.includes('application/json')) {
    return res.status(403).json({ ok: false, error: 'Forbidden: administrator access required.' });
  }
  return res.status(403).send('Forbidden: administrator access required.');
}

export function requireLocalhostOrAuth(req, res, next) {
  const ip = req.ip || req.socket?.remoteAddress || '';
  const isLocal = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
  if (isLocal || (req.session && req.session.user)) {
    return next();
  }
  return res.status(403).json({ ok: false, error: 'Forbidden' });
}

export function requireLocalhostOnly(req, res, next) {
  const ip = req.ip || req.socket?.remoteAddress || '';
  const isLocal = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
  if (isLocal) {
    return next();
  }
  return res.status(403).json({ ok: false, error: 'Localhost only' });
}
