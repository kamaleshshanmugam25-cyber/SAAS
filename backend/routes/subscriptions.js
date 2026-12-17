const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const { runQuery, getQuery, allQuery } = require('../config/database');
const { requireAuth, requireRole } = require('../middleware/auth');
const { logAudit } = require('../middleware/audit');

// POST /api/subscriptions/checkout
// Customer subscribes to an application plan
router.post('/checkout', requireAuth, requireRole(['owner', 'admin', 'superadmin']), async (req, res) => {
  try {
    const { planId, paymentMethod = 'razorpay_sim' } = req.body;
    const orgId = req.user.organization_id;

    if (!orgId) {
      return res.status(400).json({ success: false, error: 'User does not belong to any organization.' });
    }

    // 1. Fetch Plan and its Application
    const plan = await getQuery(`
      SELECT p.id, p.application_id, p.name as plan_name, p.price_inr, p.price_usd, p.billing_cycle,
             a.id as app_id, a.slug as app_slug, a.name as app_name
      FROM plans p
      JOIN applications a ON a.id = p.application_id
      WHERE p.id = ?
    `, [planId]);

    if (!plan) {
      return res.status(404).json({ success: false, error: 'Requested subscription plan not found.' });
    }

    // 2. Fetch Organization currency preference
    const org = await getQuery('SELECT currency, name FROM organizations WHERE id = ?', [orgId]);
    const currency = org ? org.currency : 'INR';
    const amount = currency === 'INR' ? plan.price_inr : plan.price_usd;

    const subId = 'sub-' + crypto.randomUUID();
    const invId = 'inv-' + crypto.randomUUID();
    const invNumber = 'INV-' + new Date().getFullYear() + '-' + Math.floor(100000 + Math.random() * 900000);
    const now = new Date();
    const periodEnd = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

    // 3. Upsert Subscription: If already subscribed, update to new plan
    const existingSub = await getQuery(
      'SELECT id FROM subscriptions WHERE organization_id = ? AND application_id = ?',
      [orgId, plan.app_id]
    );

    if (existingSub) {
      await runQuery(`
        UPDATE subscriptions
        SET plan_id = ?, status = 'active', current_period_start = ?, current_period_end = ?, gateway = ?
        WHERE id = ?
      `, [plan.id, now.toISOString(), periodEnd.toISOString(), paymentMethod, existingSub.id]);
    } else {
      await runQuery(`
        INSERT INTO subscriptions (id, organization_id, application_id, plan_id, status, current_period_start, current_period_end, gateway)
        VALUES (?, ?, ?, ?, 'active', ?, ?, ?)
      `, [subId, orgId, plan.app_id, plan.id, now.toISOString(), periodEnd.toISOString(), paymentMethod]);
    }

    // 4. Grant Entitlement in entitlements table
    const existingEnt = await getQuery(
      'SELECT id FROM entitlements WHERE organization_id = ? AND application_id = ?',
      [orgId, plan.app_id]
    );

    if (existingEnt) {
      await runQuery(`
        UPDATE entitlements
        SET status = 'active', granted_at = ?, expires_at = ?
        WHERE id = ?
      `, [now.toISOString(), periodEnd.toISOString(), existingEnt.id]);
    } else {
      const entId = 'ent-' + crypto.randomUUID();
      await runQuery(`
        INSERT INTO entitlements (id, organization_id, application_id, status, granted_at, expires_at)
        VALUES (?, ?, ?, 'active', ?, ?)
      `, [entId, orgId, plan.app_id, now.toISOString(), periodEnd.toISOString()]);
    }

    // 5. Generate Invoice Record
    await runQuery(`
      INSERT INTO invoices (id, organization_id, subscription_id, invoice_number, amount, currency, status, plan_name)
      VALUES (?, ?, ?, ?, ?, ?, 'paid', ?)
    `, [invId, orgId, existingSub ? existingSub.id : subId, invNumber, amount, currency, `${plan.app_name} - ${plan.plan_name}`]);

    // 6. Security Audit Log
    await logAudit({
      organizationId: orgId,
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'SUBSCRIPTION_ACTIVATED',
      resourceType: 'SUBSCRIPTION',
      resourceId: existingSub ? existingSub.id : subId,
      ipAddress: req.ip || '127.0.0.1',
      details: {
        application: plan.app_name,
        plan: plan.plan_name,
        amount,
        currency,
        invoice: invNumber
      }
    });

    return res.status(201).json({
      success: true,
      message: `Congratulations! Your organization is now subscribed to ${plan.app_name} (${plan.plan_name}). Access has been provisioned.`,
      subscription: {
        id: existingSub ? existingSub.id : subId,
        application: plan.app_name,
        appSlug: plan.app_slug,
        plan: plan.plan_name,
        amount,
        currency,
        invoiceNumber: invNumber,
        validUntil: periodEnd.toISOString()
      }
    });

  } catch (err) {
    console.error('Subscription checkout error:', err);
    return res.status(500).json({ success: false, error: 'Subscription checkout transaction failed.' });
  }
});

// GET /api/subscriptions/my
// Returns all subscriptions belonging to the current tenant
router.get('/my', requireAuth, async (req, res) => {
  try {
    const orgId = req.user.organization_id;
    if (!orgId) {
      return res.json({ success: true, subscriptions: [] });
    }

    const subscriptions = await allQuery(`
      SELECT s.id, s.status, s.current_period_start, s.current_period_end, s.created_at,
             a.id as app_id, a.slug as app_slug, a.name as app_name, a.icon as app_icon,
             p.id as plan_id, p.name as plan_name, p.price_inr, p.price_usd, p.billing_cycle
      FROM subscriptions s
      JOIN applications a ON a.id = s.application_id
      JOIN plans p ON p.id = s.plan_id
      WHERE s.organization_id = ?
      ORDER BY s.created_at DESC
    `, [orgId]);

    return res.json({
      success: true,
      subscriptions
    });
  } catch (err) {
    console.error('Fetch my subscriptions error:', err);
    return res.status(500).json({ success: false, error: 'Failed to fetch subscription records.' });
  }
});

// POST /api/subscriptions/:id/cancel
router.post('/:id/cancel', requireAuth, requireRole(['owner', 'superadmin']), async (req, res) => {
  try {
    const { id } = req.params;
    const orgId = req.user.organization_id;

    const sub = await getQuery(
      'SELECT id, application_id, status FROM subscriptions WHERE id = ? AND organization_id = ?',
      [id, orgId]
    );

    if (!sub) {
      return res.status(404).json({ success: false, error: 'Subscription not found.' });
    }

    // Update subscription status
    await runQuery("UPDATE subscriptions SET status = 'cancelled' WHERE id = ?", [id]);

    // Revoke Entitlement
    await runQuery(
      "UPDATE entitlements SET status = 'revoked' WHERE organization_id = ? AND application_id = ?",
      [orgId, sub.application_id]
    );

    // Audit Log
    await logAudit({
      organizationId: orgId,
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'SUBSCRIPTION_CANCELLED',
      resourceType: 'SUBSCRIPTION',
      resourceId: id,
      ipAddress: req.ip || '127.0.0.1',
      details: { subscriptionId: id }
    });

    return res.json({
      success: true,
      message: 'Subscription has been cancelled. Application access revoked.'
    });
  } catch (err) {
    console.error('Cancel sub error:', err);
    return res.status(500).json({ success: false, error: 'Failed to cancel subscription.' });
  }
});

// GET /api/subscriptions/invoices
router.get('/invoices', requireAuth, async (req, res) => {
  try {
    const orgId = req.user.organization_id;
    if (!orgId) {
      return res.json({ success: true, invoices: [] });
    }

    const invoices = await allQuery(
      'SELECT * FROM invoices WHERE organization_id = ? ORDER BY created_at DESC',
      [orgId]
    );

    return res.json({ success: true, invoices });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Failed to retrieve invoices.' });
  }
});

// POST /api/subscriptions/webhook (Payment Gateway Webhook Simulator)
router.post('/webhook', async (req, res) => {
  try {
    const { event, subscriptionId, signature } = req.body;
    
    // In production, verify crypto HMAC-SHA256 signature from Razorpay / Stripe
    console.log(`[PAYMENT WEBHOOK RECEIVED] Event: ${event}, Sub: ${subscriptionId}`);

    if (event === 'payment.failed') {
      await runQuery("UPDATE subscriptions SET status = 'past_due' WHERE id = ?", [subscriptionId]);
      return res.json({ received: true, status: 'subscription_past_due' });
    } else if (event === 'subscription.expired') {
      const sub = await getQuery('SELECT organization_id, application_id FROM subscriptions WHERE id = ?', [subscriptionId]);
      if (sub) {
        await runQuery("UPDATE subscriptions SET status = 'expired' WHERE id = ?", [subscriptionId]);
        await runQuery("UPDATE entitlements SET status = 'revoked' WHERE organization_id = ? AND application_id = ?", [sub.organization_id, sub.application_id]);
      }
      return res.json({ received: true, status: 'subscription_expired' });
    }

    return res.json({ received: true, status: 'processed' });
  } catch (err) {
    console.error('Webhook error:', err);
    return res.status(500).json({ error: 'Webhook processing error.' });
  }
});

module.exports = router;
