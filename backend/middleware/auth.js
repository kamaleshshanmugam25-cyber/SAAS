const jwt = require('jsonwebtoken');
const { getQuery } = require('../config/database');

const JWT_SECRET = process.env.JWT_SECRET || 'super_secret_saas_platform_key_2026_jwt_token';

// Verify JWT and populate req.user and req.organization
const requireAuth = async (req, res, next) => {
  try {
    let token = null;
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.split(' ')[1];
    } else if (req.query.token) {
      token = req.query.token;
    }

    if (!token) {
      return res.status(401).json({
        success: false,
        error: 'Authentication required. No token provided.'
      });
    }

    const decoded = jwt.verify(token, JWT_SECRET);
    
    // Fetch user from DB
    const user = await getQuery(
      'SELECT id, organization_id, email, name, role, is_verified, status FROM users WHERE id = ?',
      [decoded.userId]
    );

    if (!user) {
      return res.status(401).json({
        success: false,
        error: 'User account not found or deactivated.'
      });
    }

    if (user.status !== 'active') {
      return res.status(403).json({
        success: false,
        error: 'User account is currently suspended. Please contact support.'
      });
    }

    // If user belongs to an organization, fetch and check organization status
    if (user.organization_id) {
      const org = await getQuery(
        'SELECT id, name, slug, status, country, currency, billing_email FROM organizations WHERE id = ?',
        [user.organization_id]
      );

      if (!org) {
        return res.status(403).json({
          success: false,
          error: 'Organization record not found.'
        });
      }

      if (org.status !== 'active') {
        return res.status(403).json({
          success: false,
          error: `Access Denied: Your organization (${org.name}) is currently ${org.status}. Please contact platform billing or administrator.`
        });
      }

      req.organization = org;
    }

    req.user = user;
    next();
  } catch (err) {
    return res.status(401).json({
      success: false,
      error: 'Invalid or expired authentication session. Please log in again.'
    });
  }
};

// Require specific role(s)
const requireRole = (allowedRoles = []) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ success: false, error: 'Unauthorized.' });
    }

    // SuperAdmin always has full access
    if (req.user.role === 'superadmin') {
      return next();
    }

    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        error: `Forbidden: This action requires one of the following roles: [${allowedRoles.join(', ')}]. You are logged in as '${req.user.role}'.`
      });
    }

    next();
  };
};

// Require SuperAdmin specifically
const requireSuperAdmin = (req, res, next) => {
  if (!req.user || req.user.role !== 'superadmin') {
    return res.status(403).json({
      success: false,
      error: 'Access Denied: Super Admin privileges are required.'
    });
  }
  next();
};

module.exports = {
  requireAuth,
  requireRole,
  requireSuperAdmin,
  JWT_SECRET
};
