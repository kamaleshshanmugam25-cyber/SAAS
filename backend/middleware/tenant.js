const { getQuery, allQuery } = require('../config/database');

/**
 * Middleware: Verify that the user's organization has an active entitlement
 * to the requested application (by slug, e.g. 'etms', 'bistroq').
 */
const requireEntitlement = (appSlug) => {
  return async (req, res, next) => {
    try {
      if (!req.user || !req.organization) {
        return res.status(401).json({
          success: false,
          error: 'Unauthorized: Missing tenant or user context.'
        });
      }

      // SuperAdmin can preview any application
      if (req.user.role === 'superadmin') {
        return next();
      }

      const orgId = req.organization.id;

      // 1. Find the application ID by slug
      const app = await getQuery(
        'SELECT id, slug, name, status, entitlement_key FROM applications WHERE slug = ?',
        [appSlug]
      );

      if (!app) {
        return res.status(404).json({
          success: false,
          error: `Application '${appSlug}' does not exist on this platform.`
        });
      }

      if (app.status !== 'active' && app.status !== 'beta') {
        return res.status(503).json({
          success: false,
          error: `Application '${app.name}' is currently offline for maintenance.`
        });
      }

      // 2. Check active entitlement
      const entitlement = await getQuery(`
        SELECT e.id, e.status, e.granted_at, e.expires_at, s.status as subscription_status, p.name as plan_name
        FROM entitlements e
        JOIN subscriptions s ON s.organization_id = e.organization_id AND s.application_id = e.application_id
        JOIN plans p ON p.id = s.plan_id
        WHERE e.organization_id = ? 
          AND e.application_id = ? 
          AND e.status = 'active'
          AND s.status IN ('active', 'trial')
        ORDER BY s.created_at DESC
        LIMIT 1
      `, [orgId, app.id]);

      if (!entitlement) {
        return res.status(403).json({
          success: false,
          entitlementDenied: true,
          application: app.name,
          error: `Entitlement Denied: Your organization (${req.organization.name}) does not hold an active subscription to '${app.name}'. Please visit the SaaS Marketplace to purchase a subscription plan.`
        });
      }

      // Attach app and entitlement details to request
      req.appEntitlement = {
        application: app,
        plan: entitlement.plan_name,
        status: entitlement.subscription_status
      };

      next();
    } catch (err) {
      console.error('Entitlement check failure:', err);
      return res.status(500).json({
        success: false,
        error: 'Failed to verify application entitlement.'
      });
    }
  };
};

/**
 * Tenant Boundary Enforcer:
 * Validates that any requested organization_id matching query parameters,
 * path parameters, or body strictly matches req.organization.id (preventing BOLA/IDOR).
 */
const enforceTenantIsolation = (req, res, next) => {
  if (req.user && req.user.role === 'superadmin') {
    return next(); // Superadmin can inspect all tenants
  }

  const requestedOrgId = req.params.orgId || req.query.orgId || req.body.orgId || req.body.organization_id;
  
  if (requestedOrgId && requestedOrgId !== req.organization.id) {
    return res.status(403).json({
      success: false,
      error: 'Security Alert: Access to cross-tenant resources is strictly prohibited.'
    });
  }

  next();
};

module.exports = {
  requireEntitlement,
  enforceTenantIsolation
};
