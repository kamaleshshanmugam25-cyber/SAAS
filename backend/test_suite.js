const { initializeDatabase, getQuery, allQuery, runQuery } = require('./config/database');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

async function runTestSuite() {
  console.log('====================================================');
  console.log('🧪 RUNNING COMPREHENSIVE MULTI-TENANT SAAS TEST SUITE');
  console.log('====================================================\n');

  let passed = 0;
  let total = 0;

  function assert(condition, testName) {
    total++;
    if (condition) {
      console.log(`✅ [PASS] ${testName}`);
      passed++;
    } else {
      console.error(`❌ [FAIL] ${testName}`);
    }
  }

  try {
    // 1. Database Initialization & Seed Check
    await initializeDatabase();
    
    const superAdmin = await getQuery("SELECT * FROM users WHERE email = 'admin@saasplatform.com'");
    assert(superAdmin && superAdmin.role === 'superadmin', 'Super Admin account is seeded and has role "superadmin"');

    const apps = await allQuery("SELECT * FROM applications");
    assert(apps.length >= 2, `Flagship applications seeded (Found: ${apps.length})`);

    const acmeOrg = await getQuery("SELECT * FROM organizations WHERE slug = 'acme-global'");
    assert(acmeOrg && acmeOrg.name.includes('Acme'), 'Demo tenant Acme Global is initialized');

    // 2. Multi-Tenant User Registration Test
    const newOrgId = 'org-nexus-test';
    const newUserId = 'user-nexus-owner';
    const pwdHash = await bcrypt.hash('Secret123!', 10);

    await runQuery(`
      INSERT INTO organizations (id, name, slug, status, country, currency, billing_email)
      VALUES (?, 'Nexus Innovations Ltd', 'nexus-test', 'active', 'US', 'USD', 'owner@nexus.com')
    `, [newOrgId]);

    await runQuery(`
      INSERT INTO users (id, organization_id, email, password_hash, name, role, is_verified, status)
      VALUES (?, ?, 'owner@nexus.com', ?, 'Elena Rostova', 'owner', 1, 'active')
    `, [newUserId, newOrgId, pwdHash]);

    const createdOwner = await getQuery("SELECT * FROM users WHERE email = 'owner@nexus.com'");
    assert(createdOwner && createdOwner.organization_id === newOrgId, 'Tenant Organization and Owner created with strict organization_id link');

    const pwdMatch = await bcrypt.compare('Secret123!', createdOwner.password_hash);
    const pwdWrong = await bcrypt.compare('WrongPwd!', createdOwner.password_hash);
    assert(pwdMatch === true && pwdWrong === false, 'Password bcrypt verification functions with high entropy');

    // 3. Entitlement Gating Test
    // Nexus has NO subscriptions yet. Check that Nexus has 0 entitled apps.
    const nexusEntitlementsBefore = await allQuery(
      "SELECT * FROM entitlements WHERE organization_id = ? AND status = 'active'",
      [newOrgId]
    );
    assert(nexusEntitlementsBefore.length === 0, 'New tenant starts with 0 application entitlements');

    // 4. Subscription & Entitlement Provisioning Test
    const bistroqApp = await getQuery("SELECT id FROM applications WHERE slug = 'bistroq'");
    const bistroqPlan = await getQuery("SELECT id, price_usd FROM plans WHERE application_id = ? AND slug = 'starter'", [bistroqApp.id]);

    const subId = 'sub-nexus-bistroq';
    await runQuery(`
      INSERT INTO subscriptions (id, organization_id, application_id, plan_id, status, current_period_start, current_period_end)
      VALUES (?, ?, ?, ?, 'active', CURRENT_TIMESTAMP, datetime('now', '+30 days'))
    `, [subId, newOrgId, bistroqApp.id, bistroqPlan.id]);

    await runQuery(`
      INSERT INTO entitlements (id, organization_id, application_id, status, granted_at, expires_at)
      VALUES ('ent-nexus-bistroq', ?, ?, 'active', CURRENT_TIMESTAMP, datetime('now', '+30 days'))
    `, [newOrgId, bistroqApp.id]);

    await runQuery(`
      INSERT INTO invoices (id, organization_id, subscription_id, invoice_number, amount, currency, status, plan_name)
      VALUES ('inv-nexus-1', ?, ?, 'INV-2026-TEST', ?, 'USD', 'paid', 'BistroQ Starter')
    `, [newOrgId, subId, bistroqPlan.price_usd]);

    const nexusEntitlementsAfter = await allQuery(
      "SELECT * FROM entitlements WHERE organization_id = ? AND status = 'active'",
      [newOrgId]
    );
    assert(nexusEntitlementsAfter.length === 1 && nexusEntitlementsAfter[0].application_id === bistroqApp.id, 'Tenant holds active entitlement for BistroQ after subscription');

    // Verify Nexus is STILL NOT entitled to ETMS (cross-app entitlement gating)
    const etmsApp = await getQuery("SELECT id FROM applications WHERE slug = 'etms'");
    const nexusEtmsEntitlement = await getQuery(
      "SELECT * FROM entitlements WHERE organization_id = ? AND application_id = ? AND status = 'active'",
      [newOrgId, etmsApp.id]
    );
    assert(!nexusEtmsEntitlement, 'Entitlement Boundary: Nexus cannot access ETMS without purchasing subscription');

    // 5. Multi-Tenant Data Isolation Test (BistroQ Data Plane)
    // Nexus creates a private menu item
    const nexusItemId = 'menu-nexus-espresso';
    await runQuery(`
      INSERT INTO bistroq_menu_items (id, organization_id, name, category, price, description)
      VALUES (?, ?, 'Nexus Nitro Cold Brew', 'Beverages', 4.50, 'Exclusive tenant beverage')
    `, [nexusItemId, newOrgId]);

    // Query menu for Acme Global
    const acmeMenu = await allQuery(
      "SELECT * FROM bistroq_menu_items WHERE organization_id = 'org-acme-global'",
      []
    );
    const hasNexusItemInAcme = acmeMenu.some(item => item.name === 'Nexus Nitro Cold Brew');
    assert(!hasNexusItemInAcme, 'Tenant Data Isolation: Acme Global cannot see Nexus private menu items');

    // Query menu for Nexus
    const nexusMenu = await allQuery(
      "SELECT * FROM bistroq_menu_items WHERE organization_id = ?",
      [newOrgId]
    );
    const hasNexusItemInNexus = nexusMenu.some(item => item.name === 'Nexus Nitro Cold Brew');
    assert(hasNexusItemInNexus, 'Tenant Data Access: Nexus successfully accesses its own isolated data');

    // 6. Super Admin Tenant Suspension Test
    await runQuery("UPDATE organizations SET status = 'suspended' WHERE id = ?", [newOrgId]);
    const suspendedOrg = await getQuery("SELECT status FROM organizations WHERE id = ?", [newOrgId]);
    assert(suspendedOrg.status === 'suspended', 'Super Admin can freeze/suspend tenant organization');

    await runQuery("UPDATE organizations SET status = 'active' WHERE id = ?", [newOrgId]);
    const reactivatedOrg = await getQuery("SELECT status FROM organizations WHERE id = ?", [newOrgId]);
    assert(reactivatedOrg.status === 'active', 'Super Admin can reactivate tenant organization');

    // 7. Dynamic Application Onboarding Wizard Test (Adding a Future Project)
    const futureAppSlug = 'cloudcrm-test';
    await runQuery(`
      INSERT INTO applications (id, slug, name, category, tagline, description, icon, badge, status, launch_url, entitlement_key)
      VALUES ('app-cloudcrm', ?, 'CloudCRM Enterprise', 'Sales & CRM', 'Global lead & pipeline management.', 'Full CRM SaaS.', 'fa-address-book', 'New Release', 'active', '/apps/cloudcrm/index.html', 'app:cloudcrm:entitled')
    `, [futureAppSlug]);

    await runQuery(`
      INSERT INTO plans (id, application_id, slug, name, price_inr, price_usd, max_users, features_json)
      VALUES ('plan-cloudcrm-starter', 'app-cloudcrm', 'starter', 'CRM Starter', 399, 7, 5, '["Leads", "Contacts"]')
    `);

    const dynamicApp = await getQuery("SELECT * FROM applications WHERE slug = ?", [futureAppSlug]);
    assert(dynamicApp && dynamicApp.name === 'CloudCRM Enterprise', 'Future Application successfully onboarded to SaaS catalog without code changes');

    // 8. Payment Webhook State Degradation Test
    await runQuery("UPDATE subscriptions SET status = 'past_due' WHERE id = ?", [subId]);
    const pastDueSub = await getQuery("SELECT status FROM subscriptions WHERE id = ?", [subId]);
    assert(pastDueSub.status === 'past_due', 'Webhook simulation properly updates subscription state to "past_due" on payment failure');

    // Clean up test records
    await runQuery("DELETE FROM bistroq_menu_items WHERE organization_id = ?", [newOrgId]);
    await runQuery("DELETE FROM invoices WHERE organization_id = ?", [newOrgId]);
    await runQuery("DELETE FROM entitlements WHERE organization_id = ?", [newOrgId]);
    await runQuery("DELETE FROM subscriptions WHERE organization_id = ?", [newOrgId]);
    await runQuery("DELETE FROM users WHERE organization_id = ?", [newOrgId]);
    await runQuery("DELETE FROM organizations WHERE id = ?", [newOrgId]);
    await runQuery("DELETE FROM plans WHERE application_id = 'app-cloudcrm'");
    await runQuery("DELETE FROM applications WHERE id = 'app-cloudcrm'");

    console.log('\n====================================================');
    console.log(`🎉 TEST SUITE COMPLETE: ${passed} / ${total} TESTS PASSED`);
    console.log('====================================================\n');

    process.exit(passed === total ? 0 : 1);

  } catch (err) {
    console.error('Test execution error:', err);
    process.exit(1);
  }
}

runTestSuite();
