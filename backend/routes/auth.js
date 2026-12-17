const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { runQuery, getQuery, allQuery } = require('../config/database');
const { requireAuth, JWT_SECRET } = require('../middleware/auth');
const { logAudit } = require('../middleware/audit');

// POST /api/auth/register
// Creates an Organization + Owner User
router.post('/register', async (req, res) => {
  try {
    const { companyName, fullName, email, password, country, currency } = req.body;

    if (!companyName || !fullName || !email || !password) {
      return res.status(400).json({
        success: false,
        error: 'Please provide company name, your full name, email, and a secure password.'
      });
    }

    // Check if email already registered
    const existingUser = await getQuery('SELECT id FROM users WHERE email = ?', [email.trim().toLowerCase()]);
    if (existingUser) {
      return res.status(409).json({
        success: false,
        error: 'An account with this email address already exists. Please log in.'
      });
    }

    // Create unique slug for company
    let baseSlug = companyName.toLowerCase().replace(/[^a-z0-9]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '') || 'company';
    let slug = baseSlug;
    let counter = 1;
    while (await getQuery('SELECT id FROM organizations WHERE slug = ?', [slug])) {
      slug = `${baseSlug}-${counter++}`;
    }

    const orgId = 'org-' + crypto.randomUUID();
    const userId = 'user-' + crypto.randomUUID();
    const passwordHash = await bcrypt.hash(password, 10);
    const orgCurrency = currency || (country === 'IN' ? 'INR' : 'USD');

    // 1. Insert Organization
    await runQuery(`
      INSERT INTO organizations (id, name, slug, status, country, currency, billing_email)
      VALUES (?, ?, ?, 'active', ?, ?, ?)
    `, [orgId, companyName.trim(), slug, country || 'IN', orgCurrency, email.trim().toLowerCase()]);

    // 2. Insert Owner User
    await runQuery(`
      INSERT INTO users (id, organization_id, email, password_hash, name, role, is_verified, status)
      VALUES (?, ?, ?, ?, ?, 'owner', 1, 'active')
    `, [userId, orgId, email.trim().toLowerCase(), passwordHash, fullName.trim()]);

    // 3. Log Audit
    await logAudit({
      organizationId: orgId,
      userId: userId,
      userEmail: email.trim().toLowerCase(),
      action: 'ORGANIZATION_REGISTERED',
      resourceType: 'ORGANIZATION',
      resourceId: orgId,
      ipAddress: req.ip || '127.0.0.1',
      details: { companyName, slug, currency: orgCurrency }
    });

    // 4. Generate JWT
    const token = jwt.sign(
      { userId, organizationId: orgId, role: 'owner', email: email.trim().toLowerCase() },
      JWT_SECRET,
      { expiresIn: '7d' }
    );

    return res.status(201).json({
      success: true,
      message: 'Organization account created successfully!',
      token,
      user: {
        id: userId,
        name: fullName.trim(),
        email: email.trim().toLowerCase(),
        role: 'owner'
      },
      organization: {
        id: orgId,
        name: companyName.trim(),
        slug,
        currency: orgCurrency,
        country: country || 'IN'
      }
    });

  } catch (err) {
    console.error('Registration error:', err);
    return res.status(500).json({ success: false, error: 'Internal server error during registration.' });
  }
});

// POST /api/auth/login
router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ success: false, error: 'Email and password are required.' });
    }

    const cleanEmail = email.trim().toLowerCase();
    const user = await getQuery(`
      SELECT u.id, u.organization_id, u.email, u.password_hash, u.name, u.role, u.is_verified, u.status,
             o.name as org_name, o.slug as org_slug, o.status as org_status, o.currency as org_currency
      FROM users u
      LEFT JOIN organizations o ON o.id = u.organization_id
      WHERE u.email = ?
    `, [cleanEmail]);

    if (!user) {
      return res.status(401).json({ success: false, error: 'Invalid email or password.' });
    }

    if (user.status !== 'active') {
      return res.status(403).json({ success: false, error: 'Account suspended. Please reach out to your administrator.' });
    }

    // Check organization suspension (if not superadmin)
    if (user.role !== 'superadmin' && user.org_status && user.org_status !== 'active') {
      return res.status(403).json({
        success: false,
        error: `Organization Access Suspended: ${user.org_name} is currently inactive. Contact platform support.`
      });
    }

    const isMatch = await bcrypt.compare(password, user.password_hash);
    if (!isMatch) {
      await logAudit({
        organizationId: user.organization_id,
        userId: user.id,
        userEmail: cleanEmail,
        action: 'LOGIN_FAILED',
        resourceType: 'AUTH',
        ipAddress: req.ip || '127.0.0.1',
        details: { reason: 'Invalid password' }
      });
      return res.status(401).json({ success: false, error: 'Invalid email or password.' });
    }

    // Fetch Entitled Applications
    const entitlements = await allQuery(`
      SELECT a.id, a.slug, a.name, a.icon, p.name as plan_name, s.status as subscription_status, s.current_period_end
      FROM entitlements e
      JOIN applications a ON a.id = e.application_id
      JOIN subscriptions s ON s.organization_id = e.organization_id AND s.application_id = e.application_id
      JOIN plans p ON p.id = s.plan_id
      WHERE e.organization_id = ? AND e.status = 'active' AND s.status IN ('active', 'trial')
    `, [user.organization_id || '']);

    // Generate Token
    const token = jwt.sign(
      { userId: user.id, organizationId: user.organization_id, role: user.role, email: cleanEmail },
      JWT_SECRET,
      { expiresIn: '7d' }
    );

    // Audit Log
    await logAudit({
      organizationId: user.organization_id,
      userId: user.id,
      userEmail: cleanEmail,
      action: 'LOGIN_SUCCESS',
      resourceType: 'AUTH',
      ipAddress: req.ip || '127.0.0.1',
      details: { role: user.role }
    });

    return res.json({
      success: true,
      message: 'Login successful',
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role
      },
      organization: user.organization_id ? {
        id: user.organization_id,
        name: user.org_name,
        slug: user.org_slug,
        currency: user.org_currency
      } : null,
      entitlements: entitlements || []
    });

  } catch (err) {
    console.error('Login error:', err);
    return res.status(500).json({ success: false, error: 'Internal server error during login.' });
  }
});

// GET /api/auth/me
router.get('/me', requireAuth, async (req, res) => {
  try {
    let entitlements = [];
    if (req.user.organization_id) {
      entitlements = await allQuery(`
        SELECT a.id, a.slug, a.name, a.icon, a.category, p.name as plan_name, s.status as subscription_status, s.current_period_end
        FROM entitlements e
        JOIN applications a ON a.id = e.application_id
        JOIN subscriptions s ON s.organization_id = e.organization_id AND s.application_id = e.application_id
        JOIN plans p ON p.id = s.plan_id
        WHERE e.organization_id = ? AND e.status = 'active' AND s.status IN ('active', 'trial')
      `, [req.user.organization_id]);
    }

    return res.json({
      success: true,
      user: req.user,
      organization: req.organization || null,
      entitlements
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Failed to retrieve profile.' });
  }
});

module.exports = router;
