const { runQuery } = require('../config/database');
const crypto = require('crypto');

const logAudit = async ({
  organizationId = null,
  userId = null,
  userEmail = null,
  action,
  resourceType = null,
  resourceId = null,
  ipAddress = '127.0.0.1',
  details = {}
}) => {
  try {
    const id = 'audit-' + crypto.randomUUID();
    const detailsJson = typeof details === 'string' ? details : JSON.stringify(details);
    
    await runQuery(`
      INSERT INTO audit_logs (id, organization_id, user_id, user_email, action, resource_type, resource_id, ip_address, details_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [id, organizationId, userId, userEmail, action, resourceType, resourceId, ipAddress, detailsJson]);
  } catch (err) {
    console.error('Failed to write audit log:', err.message);
  }
};

module.exports = {
  logAudit
};
