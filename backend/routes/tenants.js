const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { runQuery, getQuery, allQuery } = require('../config/database');
const { requireAuth, requireRole } = require('../middleware/auth');
const { logAudit } = require('../middleware/audit');

// GET /api/tenants/profile
router.get('/profile', requireAuth, async (req, res) => {
  try {
    const orgId = req.user.organization_id;
    if (!orgId) {
      return res.status(404).json({ success: false, error: 'No organization linked to this account.' });
    }

    const org = await getQuery('SELECT * FROM organizations WHERE id = ?', [orgId]);
    const membersCount = await getQuery('SELECT COUNT(*) as count FROM users WHERE organization_id = ?', [orgId]);
    const appsCount = await getQuery("SELECT COUNT(*) as count FROM entitlements WHERE organization_id = ? AND status = 'active'", [orgId]);

    return res.json({
      success: true,
      organization: {
        ...org,
        totalMembers: membersCount ? membersCount.count : 0,
        activeApps: appsCount ? appsCount.count : 0
      }
    });
  } catch (err) {
    console.error('Tenant profile error:', err);
    return res.status(500).json({ success: false, error: 'Failed to retrieve tenant profile.' });
  }
});

// PUT /api/tenants/profile
router.put('/profile', requireAuth, requireRole(['owner', 'superadmin']), async (req, res) => {
  try {
    const orgId = req.user.organization_id;
    const { name, country, currency, billingEmail } = req.body;

    await runQuery(`
      UPDATE organizations 
      SET name = COALESCE(?, name),
          country = COALESCE(?, country),
          currency = COALESCE(?, currency),
          billing_email = COALESCE(?, billing_email),
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `, [name, country, currency, billingEmail, orgId]);

    await logAudit({
      organizationId: orgId,
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'ORGANIZATION_UPDATED',
      resourceType: 'ORGANIZATION',
      resourceId: orgId,
      ipAddress: req.ip || '127.0.0.1',
      details: { name, country, currency }
    });

    return res.json({ success: true, message: 'Organization profile updated successfully.' });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Failed to update organization profile.' });
  }
});

// GET /api/tenants/members
// Strictly retrieves users belonging to req.organization.id
router.get('/members', requireAuth, async (req, res) => {
  try {
    const orgId = req.user.organization_id;
    if (!orgId) {
      return res.json({ success: true, members: [] });
    }

    const members = await allQuery(`
      SELECT id, name, email, role, is_verified, status, created_at
      FROM users
      WHERE organization_id = ?
      ORDER BY role ASC, created_at DESC
    `, [orgId]);

    return res.json({ success: true, members });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Failed to retrieve team members.' });
  }
});

// POST /api/tenants/members
// Invite/create a team member into this tenant
router.post('/members', requireAuth, requireRole(['owner', 'admin', 'superadmin']), async (req, res) => {
  try {
    const orgId = req.user.organization_id;
    const { name, email, role = 'employee', defaultPassword = 'Password123!' } = req.body;

    if (!name || !email) {
      return res.status(400).json({ success: false, error: 'Member name and email are required.' });
    }

    const cleanEmail = email.trim().toLowerCase();
    const existing = await getQuery('SELECT id FROM users WHERE email = ?', [cleanEmail]);
    if (existing) {
      return res.status(409).json({ success: false, error: 'A user with this email address already exists.' });
    }

    // Assignable roles within tenant: 'admin' or 'employee' (Owner can only be transferred, superadmin cannot be assigned)
    const assignedRole = role === 'admin' ? 'admin' : 'employee';
    const newUserId = 'user-' + crypto.randomUUID();
    const passwordHash = await bcrypt.hash(defaultPassword, 10);

    await runQuery(`
      INSERT INTO users (id, organization_id, email, password_hash, name, role, is_verified, status)
      VALUES (?, ?, ?, ?, ?, ?, 1, 'active')
    `, [newUserId, orgId, cleanEmail, passwordHash, name.trim(), assignedRole]);

    await logAudit({
      organizationId: orgId,
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'TEAM_MEMBER_INVITED',
      resourceType: 'USER',
      resourceId: newUserId,
      ipAddress: req.ip || '127.0.0.1',
      details: { invitedEmail: cleanEmail, role: assignedRole }
    });

    return res.status(201).json({
      success: true,
      message: `Team member ${name} invited as ${assignedRole}. Temporary password: ${defaultPassword}`,
      member: {
        id: newUserId,
        name: name.trim(),
        email: cleanEmail,
        role: assignedRole,
        status: 'active'
      }
    });

  } catch (err) {
    console.error('Add member error:', err);
    return res.status(500).json({ success: false, error: 'Failed to add team member.' });
  }
});

// DELETE /api/tenants/members/:id
// Remove a member from the organization
router.delete('/members/:id', requireAuth, requireRole(['owner', 'superadmin']), async (req, res) => {
  try {
    const orgId = req.user.organization_id;
    const targetUserId = req.params.id;

    if (targetUserId === req.user.id) {
      return res.status(400).json({ success: false, error: 'You cannot remove yourself from your organization.' });
    }

    // Verify user belongs to this tenant and is not owner
    const targetUser = await getQuery(
      'SELECT id, email, role FROM users WHERE id = ? AND organization_id = ?',
      [targetUserId, orgId]
    );

    if (!targetUser) {
      return res.status(404).json({ success: false, error: 'Member not found in this organization.' });
    }

    if (targetUser.role === 'owner') {
      return res.status(400).json({ success: false, error: 'Cannot remove organization owner.' });
    }

    await runQuery('DELETE FROM users WHERE id = ? AND organization_id = ?', [targetUserId, orgId]);

    await logAudit({
      organizationId: orgId,
      userId: req.user.id,
      userEmail: req.user.email,
      action: 'TEAM_MEMBER_REMOVED',
      resourceType: 'USER',
      resourceId: targetUserId,
      ipAddress: req.ip || '127.0.0.1',
      details: { removedEmail: targetUser.email }
    });

    return res.json({ success: true, message: 'Member removed from organization.' });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Failed to remove member.' });
  }
});

// GET /api/tenants/audit-logs
router.get('/audit-logs', requireAuth, async (req, res) => {
  try {
    const orgId = req.user.organization_id;
    const logs = await allQuery(
      'SELECT * FROM audit_logs WHERE organization_id = ? ORDER BY created_at DESC LIMIT 50',
      [orgId]
    );
    return res.json({ success: true, logs });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Failed to retrieve audit records.' });
  }
});

module.exports = router;
