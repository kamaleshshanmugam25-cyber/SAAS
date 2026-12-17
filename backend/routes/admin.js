const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const { runQuery, getQuery, allQuery } = require('../config/database');
const { requireAuth, requireSuperAdmin } = require('../middleware/auth');
const { logAudit } = require('../middleware/audit');

// All endpoints require SuperAdmin
router.use(requireAuth, requireSuperAdmin);

// GET /api/admin/metrics
router.get('/metrics', async (req, res) => {
  try {
    const totalTenants = await getQuery("SELECT COUNT(*) as count FROM organizations WHERE id != 'org-saas-core'");
    const activeTenants = await getQuery("SELECT COUNT(*) as count FROM organizations WHERE status = 'active' AND id != 'org-saas-core'");
    const suspendedTenants = await getQuery("SELECT COUNT(*) as count FROM organizations WHERE status = 'suspended'");
    
    const activeSubs = await getQuery("SELECT COUNT(*) as count FROM subscriptions WHERE status = 'active'");
    const totalApps = await getQuery("SELECT COUNT(*) as count FROM applications");
    const totalUsers = await getQuery("SELECT COUNT(*) as count FROM users WHERE role != 'superadmin'");

    // Revenue calculation
    const revenueInr = await getQuery(`
      SELECT SUM(p.price_inr) as total_mrr
      FROM subscriptions s
      JOIN plans p ON p.id = s.plan_id
      JOIN organizations o ON o.id = s.organization_id
      WHERE s.status = 'active' AND o.currency = 'INR'
    `);

    const revenueUsd = await getQuery(`
      SELECT SUM(p.price_usd) as total_mrr
      FROM subscriptions s
      JOIN plans p ON p.id = s.plan_id
      JOIN organizations o ON o.id = s.organization_id
      WHERE s.status = 'active' AND o.currency = 'USD'
    `);

    // Top Apps
    const topApps = await allQuery(`
      SELECT a.name, a.category, COUNT(s.id) as subscriber_count
      FROM applications a
      LEFT JOIN subscriptions s ON s.application_id = a.id AND s.status = 'active'
      GROUP BY a.id
      ORDER BY subscriber_count DESC
    `);

    res.json({
      success: true,
      metrics: {
        totalTenants: totalTenants ? totalTenants.count : 0,
        activeTenants: activeTenants ? activeTenants.count : 0,
        suspendedTenants: suspendedTenants ? suspendedTenants.count : 0,
        activeSubscriptions: activeSubs ? activeSubs.count : 0,
        totalApplications: totalApps ? totalApps.count : 0,
        totalUsers: totalUsers ? totalUsers.count : 0,
        mrrINR: (revenueInr && revenueInr.total_mrr) ? revenueInr.total_mrr : 0,
        mrrUSD: (revenueUsd && revenueUsd.total_mrr) ? revenueUsd.total_mrr : 0,
        topApps
      }
    });

  } catch (err) {
    console.error('Admin metrics error:', err);
    res.status(500).json({ success: false, error: 'Failed to compute SaaS metrics.' });
  }
});

// GET /api/admin/tenants
// List all customer organizations
router.get('/tenants', async (req, res) => {
  try {
    const tenants = await allQuery(`
      SELECT o.id, o.name, o.slug, o.status, o.country, o.currency, o.created_at,
             u.name as owner_name, u.email as owner_email,
             (SELECT COUNT(*) FROM users WHERE organization_id = o.id) as member_count,
             (SELECT COUNT(*) FROM entitlements WHERE organization_id = o.id AND status = 'active') as active_apps
      FROM organizations o
      LEFT JOIN users u ON u.organization_id = o.id AND u.role = 'owner'
      WHERE o.id != 'org-saas-core'
      ORDER BY o.created_at DESC
    `);

    res.json({ success: true, tenants });
  } catch (err) {
    res.status(500).json({ success: false, error: 'Failed to fetch tenants.' });
  }
});

// POST /api/admin/tenants/:id/status
// Suspend or Reactivate a tenant
router.post('/tenants/:id/status', async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body; // 'active' or 'suspended'

    if (!['active', 'suspended'].includes(status)) {
      return res.status(400).json({ success: false, error: "Status must be 'active' or 'suspended'." });
    }

    const org = await getQuery('SELECT name FROM organizations WHERE id = ?', [id]);
    if (!org) {
      return res.status(404).json({ success: false, error: 'Tenant organization not found.' });
    }

    await runQuery('UPDATE organizations SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [status, id]);

    await logAudit({
      organizationId: id,
      userId: req.user.id,
      userEmail: req.user.email,
      action: status === 'suspended' ? 'TENANT_SUSPENDED' : 'TENANT_REACTIVATED',
      resourceType: 'ORGANIZATION',
      resourceId: id,
      ipAddress: req.ip || '127.0.0.1',
      details: { organizationName: org.name, newStatus: status }
    });

    res.json({
      success: true,
      message: `Organization '${org.name}' has been ${status === 'suspended' ? 'suspended' : 'reactivated'}.`
    });

  } catch (err) {
    res.status(500).json({ success: false, error: 'Failed to update tenant status.' });
  }
});

// GET /api/admin/applications
// List all applications with their plan details
router.get('/applications', async (req, res) => {
  try {
    const apps = await allQuery(`
      SELECT a.*,
             (SELECT COUNT(*) FROM subscriptions WHERE application_id = a.id AND status = 'active') as active_subscribers
      FROM applications a
      ORDER BY a.created_at DESC
    `);

    const plans = await allQuery('SELECT * FROM plans');

    const result = apps.map(app => ({
      ...app,
      plans: plans.filter(p => p.application_id === app.id).map(p => ({
        ...p,
        features: JSON.parse(p.features_json || '[]')
      }))
    }));

    res.json({ success: true, applications: result });
  } catch (err) {
    res.status(500).json({ success: false, error: 'Failed to retrieve applications.' });
  }
});

// POST /api/admin/applications
// Add New Project / Application Wizard!
router.post('/applications', async (req, res) => {
  try {
    const {
      name,
      slug,
      category,
      tagline,
      description,
      icon = 'fa-cube',
      launchUrl,
      starterPriceINR = 499,
      starterPriceUSD = 9,
      proPriceINR = 999,
      proPriceUSD = 19,
      enterprisePriceINR = 2499,
      enterprisePriceUSD = 49,
      starterFeatures = ['Core feature access', '5 Users', 'Email support'],
      proFeatures = ['Advanced analytics', '25 Users', 'Priority 24/7 support'],
      enterpriseFeatures = ['Unlimited users', 'Custom integrations', 'Dedicated manager']
    } = req.body;

    if (!name || !slug || !category || !tagline) {
      return res.status(400).json({
        success: false,
        error: 'Please provide application name, unique slug, category, and tagline.'
      });
    }

    const cleanSlug = slug.toLowerCase().replace(/[^a-z0-9]/g, '-').replace(/-+/g, '-');
    const existing = await getQuery('SELECT id FROM applications WHERE slug = ?', [cleanSlug]);
    if (existing) {
      return res.status(409).json({ success: false, error: `Application slug '${cleanSlug}' already exists.` });
    }

    const appId = 'app-' + cleanSlug;
    const entitlementKey = `app:${cleanSlug}:entitled`;
    const appLaunchUrl = launchUrl || `/apps/${cleanSlug}/launch`;

    // 1. Insert Application
    await runQuery(`
      INSERT INTO applications (id, slug, name, category, tagline, description, icon, badge, status, launch_url, entitlement_key)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'New Release', 'active', ?, ?)
    `, [appId, cleanSlug, name.trim(), category.trim(), tagline.trim(), description || '', icon, appLaunchUrl, entitlementKey]);

    // 2. Insert Default 3 Plans (Starter, Professional, Enterprise)
    const starterId = `plan-${cleanSlug}-starter`;
    const proId = `plan-${cleanSlug}-pro`;
    const enterpriseId = `plan-${cleanSlug}-enterprise`;

    await runQuery(`
      INSERT INTO plans (id, application_id, slug, name, price_inr, price_usd, billing_cycle, max_users, features_json, is_popular)
      VALUES 
      (?, ?, 'starter', 'Starter Tier', ?, ?, 'monthly', 5, ?, 0),
      (?, ?, 'professional', 'Professional Tier', ?, ?, 'monthly', 25, ?, 1),
      (?, ?, 'enterprise', 'Enterprise Tier', ?, ?, 'monthly', 9999, ?, 0)
    `, [
      starterId, appId, starterPriceINR, starterPriceUSD, JSON.stringify(starterFeatures),
      proId, appId, proPriceINR, proPriceUSD, JSON.stringify(proFeatures),
      enterpriseId, appId, enterprisePriceINR, enterprisePriceUSD, JSON.stringify(enterpriseFeatures)
    ]);

    // 3. Log Audit
    await logAudit({
      organizationId: null,
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'APPLICATION_CREATED',
      resourceType: 'APPLICATION',
      resourceId: appId,
      ipAddress: req.ip || '127.0.0.1',
      details: { name, slug: cleanSlug, category }
    });

    res.status(201).json({
      success: true,
      message: `Application '${name}' successfully onboarded to the SaaS platform! Customers worldwide can now discover and purchase it.`,
      applicationId: appId,
      slug: cleanSlug
    });

  } catch (err) {
    console.error('App onboarding error:', err);
    res.status(500).json({ success: false, error: 'Failed to onboard application.' });
  }
});

// GET /api/admin/audit-logs
// View system-wide audit records
router.get('/audit-logs', async (req, res) => {
  try {
    const logs = await allQuery(`
      SELECT l.*, o.name as organization_name
      FROM audit_logs l
      LEFT JOIN organizations o ON o.id = l.organization_id
      ORDER BY l.created_at DESC
      LIMIT 100
    `);

    res.json({ success: true, logs });
  } catch (err) {
    res.status(500).json({ success: false, error: 'Failed to load platform audit logs.' });
  }
});

module.exports = router;
