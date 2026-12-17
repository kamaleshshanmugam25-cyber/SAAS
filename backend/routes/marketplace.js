const express = require('express');
const router = express.Router();
const { allQuery, getQuery } = require('../config/database');

// GET /api/marketplace/apps
// Lists all active applications with their pricing plans
router.get('/apps', async (req, res) => {
  try {
    const apps = await allQuery(`
      SELECT id, slug, name, category, tagline, description, icon, badge, status, launch_url, created_at
      FROM applications
      WHERE status IN ('active', 'beta')
      ORDER BY created_at ASC
    `);

    const plans = await allQuery(`
      SELECT id, application_id, slug, name, price_inr, price_usd, billing_cycle, max_users, features_json, is_popular
      FROM plans
      ORDER BY price_inr ASC
    `);

    // Group plans by application_id
    const appsWithPlans = apps.map(app => {
      const appPlans = plans.filter(p => p.application_id === app.id).map(p => ({
        ...p,
        features: JSON.parse(p.features_json || '[]')
      }));

      return {
        ...app,
        plans: appPlans
      };
    });

    res.json({
      success: true,
      count: appsWithPlans.length,
      applications: appsWithPlans
    });
  } catch (err) {
    console.error('Marketplace listing error:', err);
    res.status(500).json({ success: false, error: 'Failed to load application marketplace catalog.' });
  }
});

// GET /api/marketplace/apps/:slug
// Detailed view of an application
router.get('/apps/:slug', async (req, res) => {
  try {
    const app = await getQuery(
      'SELECT * FROM applications WHERE slug = ?',
      [req.params.slug]
    );

    if (!app) {
      return res.status(404).json({ success: false, error: 'Application not found in marketplace.' });
    }

    const rawPlans = await allQuery(
      'SELECT * FROM plans WHERE application_id = ? ORDER BY price_inr ASC',
      [app.id]
    );

    const plans = rawPlans.map(p => ({
      ...p,
      features: JSON.parse(p.features_json || '[]')
    }));

    res.json({
      success: true,
      application: {
        ...app,
        plans
      }
    });
  } catch (err) {
    console.error('App detail error:', err);
    res.status(500).json({ success: false, error: 'Failed to retrieve application details.' });
  }
});

module.exports = router;
