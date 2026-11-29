const jwt = require('jsonwebtoken');

function requireAdmin(req, res, next) {
  const token = req.cookies && req.cookies.navis_admin;

  if (!token) {
    return res.status(401).json({ message: 'Administrator sign-in is required.' });
  }

  try {
    const payload = jwt.verify(token, process.env.SESSION_SECRET);
    if (payload.role !== 'admin') {
      return res.status(403).json({ message: 'Administrator access is required.' });
    }
    req.admin = payload;
    return next();
  } catch (error) {
    return res.status(401).json({ message: 'Your session has expired. Please sign in again.' });
  }
}

module.exports = requireAdmin;
