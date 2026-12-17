const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { runQuery, getQuery, allQuery } = require('../config/database');
const { requireEntitlement } = require('../middleware/tenant');
const { requireAuth } = require('../middleware/auth');

const SSO_SECRET = process.env.SSO_SECRET || 'saas_sso_signature_secret_998877';

// Middleware for BistroQ: extracts tenant context from SSO token OR bearer auth
const bistroqContext = async (req, res, next) => {
  try {
    let ssoToken = req.query.sso_token || req.headers['x-sso-token'];
    
    if (ssoToken) {
      try {
        const decoded = jwt.verify(ssoToken, SSO_SECRET);
        req.tenant = {
          id: decoded.tenantId,
          name: decoded.tenantName
        };
        req.ssoUser = {
          id: decoded.userId,
          name: decoded.userName,
          role: decoded.role,
          plan: decoded.plan
        };
        return next();
      } catch (e) {
        return res.status(401).json({ success: false, error: 'SSO Token invalid or expired.' });
      }
    }

    // Fallback: If logged into SaaS portal directly
    return requireAuth(req, res, () => {
      return requireEntitlement('bistroq')(req, res, () => {
        req.tenant = req.organization;
        req.ssoUser = req.user;
        next();
      });
    });

  } catch (err) {
    return res.status(500).json({ success: false, error: 'Tenant context error in BistroQ.' });
  }
};

router.use(bistroqContext);

// GET /api/bistroq/menu
// Retrieve menu strictly for the active tenant
router.get('/menu', async (req, res) => {
  try {
    const tenantId = req.tenant.id;
    const items = await allQuery(
      'SELECT * FROM bistroq_menu_items WHERE organization_id = ? ORDER BY category, name ASC',
      [tenantId]
    );

    res.json({
      success: true,
      tenant: req.tenant.name,
      items
    });
  } catch (err) {
    res.status(500).json({ success: false, error: 'Failed to load restaurant menu.' });
  }
});

// POST /api/bistroq/menu
// Add a menu item for the tenant
router.post('/menu', async (req, res) => {
  try {
    const tenantId = req.tenant.id;
    const { name, category, price, description = '' } = req.body;

    if (!name || !category || !price) {
      return res.status(400).json({ success: false, error: 'Name, category, and price are required.' });
    }

    const id = 'menu-' + crypto.randomUUID();
    await runQuery(`
      INSERT INTO bistroq_menu_items (id, organization_id, name, category, price, description, is_available)
      VALUES (?, ?, ?, ?, ?, ?, 1)
    `, [id, tenantId, name.trim(), category.trim(), parseFloat(price), description.trim()]);

    res.status(201).json({ success: true, message: 'Item added to your restaurant menu.', itemId: id });
  } catch (err) {
    res.status(500).json({ success: false, error: 'Failed to save menu item.' });
  }
});

// GET /api/bistroq/orders
// Retrieve orders strictly for the active tenant
router.get('/orders', async (req, res) => {
  try {
    const tenantId = req.tenant.id;
    const orders = await allQuery(`
      SELECT * FROM bistroq_orders 
      WHERE organization_id = ? 
      ORDER BY created_at DESC 
      LIMIT 50
    `, [tenantId]);

    const formatted = orders.map(o => ({
      ...o,
      items: JSON.parse(o.items_json || '[]')
    }));

    res.json({
      success: true,
      tenant: req.tenant.name,
      orders: formatted
    });
  } catch (err) {
    res.status(500).json({ success: false, error: 'Failed to fetch kitchen orders.' });
  }
});

// POST /api/bistroq/orders
// Place a new order in this tenant's restaurant
router.post('/orders', async (req, res) => {
  try {
    const tenantId = req.tenant.id;
    const { customerName, tableNumber, items, totalAmount } = req.body;

    if (!tableNumber || !items || !items.length) {
      return res.status(400).json({ success: false, error: 'Table number and order items are required.' });
    }

    const orderId = 'ord-' + crypto.randomUUID();
    const orderNumber = 'ORD-' + Math.floor(100 + Math.random() * 900);

    await runQuery(`
      INSERT INTO bistroq_orders (id, organization_id, order_number, customer_name, table_number, total_amount, status, items_json)
      VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)
    `, [orderId, tenantId, orderNumber, customerName || 'Guest Diner', tableNumber, parseFloat(totalAmount), JSON.stringify(items)]);

    res.status(201).json({
      success: true,
      message: 'Order received and sent to kitchen!',
      order: {
        id: orderId,
        orderNumber,
        tableNumber,
        status: 'pending'
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, error: 'Failed to place restaurant order.' });
  }
});

// PATCH /api/bistroq/orders/:id/status
// Kitchen updates order status (pending -> preparing -> ready -> completed)
router.patch('/orders/:id/status', async (req, res) => {
  try {
    const tenantId = req.tenant.id;
    const { id } = req.params;
    const { status } = req.body;

    if (!['pending', 'preparing', 'ready', 'completed', 'cancelled'].includes(status)) {
      return res.status(400).json({ success: false, error: 'Invalid order status.' });
    }

    // Verify order belongs to tenant (Strict tenant boundary!)
    const order = await getQuery('SELECT id FROM bistroq_orders WHERE id = ? AND organization_id = ?', [id, tenantId]);
    if (!order) {
      return res.status(404).json({ success: false, error: 'Order not found in your restaurant queue.' });
    }

    await runQuery('UPDATE bistroq_orders SET status = ? WHERE id = ? AND organization_id = ?', [status, id, tenantId]);

    res.json({ success: true, message: `Order marked as '${status}'.` });
  } catch (err) {
    res.status(500).json({ success: false, error: 'Failed to update order status.' });
  }
});

module.exports = router;
