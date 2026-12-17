const express = require('express');
const router = express.Router();
const jwt = require('jsonwebtoken');
const { requireAuth } = require('../middleware/auth');
const { requireEntitlement } = require('../middleware/tenant');
const { logAudit } = require('../middleware/audit');

const SSO_SECRET = process.env.SSO_SECRET || 'saas_sso_signature_secret_998877';

// GET /api/apps/:slug/launch
// Generates secure SSO handoff token and returns destination launch URL
router.get('/:slug/launch', requireAuth, async (req, res, next) => {
  const appSlug = req.params.slug;
  // Apply entitlement check dynamically
  return requireEntitlement(appSlug)(req, res, next);
}, async (req, res) => {
  try {
    const { slug } = req.params;
    const org = req.organization || { id: 'org-saas-core', name: 'Platform Admin' };

    // Generate signed short-lived SSO Token (15 minutes)
    const ssoToken = jwt.sign(
      {
        tenantId: org.id,
        tenantName: org.name,
        userId: req.user.id,
        userName: req.user.name,
        userEmail: req.user.email,
        role: req.user.role,
        appSlug: slug,
        plan: req.appEntitlement ? req.appEntitlement.plan : 'Enterprise SuperAdmin',
        issuedAt: Date.now()
      },
      SSO_SECRET,
      { expiresIn: '15m' }
    );

    // Audit Log
    await logAudit({
      organizationId: org.id,
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'APP_LAUNCHED',
      resourceType: 'APPLICATION',
      resourceId: slug,
      ipAddress: req.ip || '127.0.0.1',
      details: {
        application: req.appEntitlement ? req.appEntitlement.application.name : slug,
        plan: req.appEntitlement ? req.appEntitlement.plan : 'SuperAdmin'
      }
    });

    let targetUrl = '';
    if (slug === 'bistroq') {
      targetUrl = `/apps/bistroq/index.html?sso_token=${ssoToken}`;
    } else if (slug === 'etms') {
      targetUrl = `/apps/etms-bridge/index.html?sso_token=${ssoToken}`;
    } else {
      // Custom external or registered app
      targetUrl = `/apps/launch-viewer.html?app=${slug}&sso_token=${ssoToken}`;
    }

    res.json({
      success: true,
      application: req.appEntitlement ? req.appEntitlement.application.name : slug,
      plan: req.appEntitlement ? req.appEntitlement.plan : 'SuperAdmin',
      ssoToken,
      launchUrl: targetUrl
    });

  } catch (err) {
    console.error('App launch error:', err);
    res.status(500).json({ success: false, error: 'Failed to initiate secure application session.' });
  }
});

// GET /api/apps/sso/verify
// Called by child applications (BistroQ, ETMS bridge) to authenticate tenant session
router.get('/sso/verify', (req, res) => {
  try {
    const token = req.query.token || req.headers['x-sso-token'];
    if (!token) {
      return res.status(401).json({ success: false, error: 'SSO Token missing.' });
    }

    const decoded = jwt.verify(token, SSO_SECRET);
    res.json({
      success: true,
      session: decoded
    });
  } catch (err) {
    res.status(401).json({ success: false, error: 'SSO Token invalid or expired.' });
  }
});

module.exports = router;
