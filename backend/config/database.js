const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const fs = require('fs');
const bcrypt = require('bcryptjs');

const dbDir = path.resolve(__dirname, '../database');
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

const dbPath = process.env.DATABASE_FILE 
  ? path.resolve(__dirname, '..', process.env.DATABASE_FILE)
  : path.join(dbDir, 'saas_core.sqlite');

const db = new sqlite3.Database(dbPath, (err) => {
  if (err) {
    console.error('Failed to connect to SQLite database:', err.message);
  } else {
    console.log(`Connected to Multi-Tenant SQLite Database at: ${dbPath}`);
  }
});

// Enable WAL mode & Foreign keys
db.serialize(() => {
  db.run('PRAGMA foreign_keys = ON');
  db.run('PRAGMA journal_mode = WAL');
});

// Helper functions for Promise-based SQL queries
const runQuery = (sql, params = []) => {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) reject(err);
      else resolve({ id: this.lastID, changes: this.changes });
    });
  });
};

const getQuery = (sql, params = []) => {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) reject(err);
      else resolve(row);
    });
  });
};

const allQuery = (sql, params = []) => {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  });
};

// Initialize schema & Seed Initial Data
const initializeDatabase = async () => {
  try {
    // 1. Organizations
    await runQuery(`
      CREATE TABLE IF NOT EXISTS organizations (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        slug TEXT UNIQUE NOT NULL,
        status TEXT DEFAULT 'active', -- active, suspended
        country TEXT DEFAULT 'IN',
        currency TEXT DEFAULT 'INR',
        billing_email TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // 2. Users
    await runQuery(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        organization_id TEXT,
        email TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        name TEXT NOT NULL,
        role TEXT DEFAULT 'employee', -- superadmin, owner, admin, employee
        is_verified INTEGER DEFAULT 1,
        status TEXT DEFAULT 'active', -- active, suspended
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE
      )
    `);

    // 3. Applications
    await runQuery(`
      CREATE TABLE IF NOT EXISTS applications (
        id TEXT PRIMARY KEY,
        slug TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        category TEXT NOT NULL,
        tagline TEXT,
        description TEXT,
        icon TEXT,
        badge TEXT DEFAULT 'Popular',
        status TEXT DEFAULT 'active', -- active, beta, maintenance
        launch_url TEXT,
        entitlement_key TEXT UNIQUE NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // 4. Plans
    await runQuery(`
      CREATE TABLE IF NOT EXISTS plans (
        id TEXT PRIMARY KEY,
        application_id TEXT NOT NULL,
        slug TEXT NOT NULL,
        name TEXT NOT NULL,
        price_inr REAL DEFAULT 0,
        price_usd REAL DEFAULT 0,
        billing_cycle TEXT DEFAULT 'monthly', -- monthly, annual
        max_users INTEGER DEFAULT 10,
        features_json TEXT,
        is_popular INTEGER DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (application_id) REFERENCES applications(id) ON DELETE CASCADE
      )
    `);

    // 5. Subscriptions
    await runQuery(`
      CREATE TABLE IF NOT EXISTS subscriptions (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL,
        application_id TEXT NOT NULL,
        plan_id TEXT NOT NULL,
        status TEXT DEFAULT 'active', -- trial, active, past_due, cancelled, expired
        current_period_start DATETIME DEFAULT CURRENT_TIMESTAMP,
        current_period_end DATETIME,
        trial_ends_at DATETIME,
        gateway TEXT DEFAULT 'simulator',
        gateway_sub_id TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
        FOREIGN KEY (application_id) REFERENCES applications(id) ON DELETE CASCADE,
        FOREIGN KEY (plan_id) REFERENCES plans(id) ON DELETE CASCADE
      )
    `);

    // 6. Entitlements
    await runQuery(`
      CREATE TABLE IF NOT EXISTS entitlements (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL,
        application_id TEXT NOT NULL,
        status TEXT DEFAULT 'active', -- active, revoked
        granted_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        expires_at DATETIME,
        FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
        FOREIGN KEY (application_id) REFERENCES applications(id) ON DELETE CASCADE,
        UNIQUE(organization_id, application_id)
      )
    `);

    // 7. Invoices
    await runQuery(`
      CREATE TABLE IF NOT EXISTS invoices (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL,
        subscription_id TEXT,
        invoice_number TEXT UNIQUE NOT NULL,
        amount REAL NOT NULL,
        currency TEXT DEFAULT 'INR',
        status TEXT DEFAULT 'paid', -- paid, pending, refunded
        plan_name TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE
      )
    `);

    // 8. Audit Logs
    await runQuery(`
      CREATE TABLE IF NOT EXISTS audit_logs (
        id TEXT PRIMARY KEY,
        organization_id TEXT,
        user_id TEXT,
        user_email TEXT,
        action TEXT NOT NULL,
        resource_type TEXT,
        resource_id TEXT,
        ip_address TEXT,
        details_json TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // 9. BistroQ Tenant-Isolated Orders & Menu Items (Demo App 2)
    await runQuery(`
      CREATE TABLE IF NOT EXISTS bistroq_menu_items (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL,
        name TEXT NOT NULL,
        category TEXT NOT NULL,
        price REAL NOT NULL,
        description TEXT,
        image_url TEXT,
        is_available INTEGER DEFAULT 1,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE
      )
    `);

    await runQuery(`
      CREATE TABLE IF NOT EXISTS bistroq_orders (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL,
        order_number TEXT NOT NULL,
        customer_name TEXT,
        table_number TEXT,
        total_amount REAL NOT NULL,
        status TEXT DEFAULT 'pending', -- pending, preparing, ready, completed, cancelled
        items_json TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE
      )
    `);

    // Seed Data
    await seedInitialData();

  } catch (error) {
    console.error('Error during database schema initialization:', error);
  }
};

const seedInitialData = async () => {
  // Check if superadmin already exists
  const existingAdmin = await getQuery("SELECT * FROM users WHERE email = 'admin@saasplatform.com'");
  if (existingAdmin) {
    return; // Already seeded
  }

  console.log('Seeding initial SaaS Platform catalog, Super Admin, and demo tenant...');
  const passwordHash = await bcrypt.hash('Password123!', 10);

  // 1. Super Admin Org & User
  await runQuery(`
    INSERT INTO organizations (id, name, slug, status, country, currency, billing_email)
    VALUES ('org-saas-core', 'SaaS Global Control Plane', 'saas-core', 'active', 'IN', 'INR', 'admin@saasplatform.com')
  `);

  await runQuery(`
    INSERT INTO users (id, organization_id, email, password_hash, name, role, is_verified, status)
    VALUES ('user-superadmin', 'org-saas-core', 'admin@saasplatform.com', ?, 'Platform SuperAdmin', 'superadmin', 1, 'active')
  `, [passwordHash]);

  // 2. Register Flagship Applications
  // App 1: ETMS
  await runQuery(`
    INSERT INTO applications (id, slug, name, category, tagline, description, icon, badge, status, launch_url, entitlement_key)
    VALUES (
      'app-etms',
      'etms',
      'Employee Task & Project Management',
      'Productivity & Workforce',
      'Enterprise project workflows, attendance check-ins, and 0-100% task velocity tracking.',
      'A multi-role workspace for teams to plan sprints, track dynamic progress metrics, clock attendance hours, collaborate on attachments, and analyze team burnout balance.',
      'fa-chart-line',
      'Featured Flagship',
      'active',
      '/apps/etms/launch',
      'app:etms:entitled'
    )
  `);

  // App 2: BistroQ
  await runQuery(`
    INSERT INTO applications (id, slug, name, category, tagline, description, icon, badge, status, launch_url, entitlement_key)
    VALUES (
      'app-bistroq',
      'bistroq',
      'BistroQ Restaurant Ordering & POS',
      'Food & Hospitality',
      'Modern digital table menus, real-time kitchen display, and online order management.',
      'The complete modern restaurant operating system. Customers order via digital menus with table QR codes, while chefs and managers monitor live kitchen order queues in real-time.',
      'fa-utensils',
      'Trending',
      'active',
      '/apps/bistroq/launch',
      'app:bistroq:entitled'
    )
  `);

  // 3. Plans for ETMS
  await runQuery(`
    INSERT INTO plans (id, application_id, slug, name, price_inr, price_usd, billing_cycle, max_users, features_json, is_popular)
    VALUES 
    (
      'plan-etms-starter',
      'app-etms',
      'starter',
      'Starter Plan',
      499,
      9,
      'monthly',
      5,
      '["Up to 5 team members", "Unlimited active tasks", "Daily In/Out attendance tracking", "Standard sprint reports", "Email support"]',
      0
    ),
    (
      'plan-etms-pro',
      'app-etms',
      'professional',
      'Professional Plan',
      999,
      19,
      'monthly',
      20,
      '["Up to 20 team members", "Dynamic 0-100% completion sliders", "Burnout & velocity analytics", "Visual sprint calendar", "File attachments (50GB)", "Priority 24/7 support"]',
      1
    ),
    (
      'plan-etms-enterprise',
      'app-etms',
      'enterprise',
      'Enterprise Plan',
      2499,
      49,
      'monthly',
      9999,
      '["Unlimited team members", "Custom department hierarchy", "AI Workload forecasting", "Dedicated account engineer", "Custom SSO & audit webhooks", "99.9% Uptime SLA"]',
      0
    )
  `);

  // 4. Plans for BistroQ
  await runQuery(`
    INSERT INTO plans (id, application_id, slug, name, price_inr, price_usd, billing_cycle, max_users, features_json, is_popular)
    VALUES 
    (
      'plan-bistroq-starter',
      'app-bistroq',
      'starter',
      'Bistro Starter',
      699,
      12,
      'monthly',
      5,
      '["Single restaurant branch", "Up to 10 dining tables", "Digital touch menu with images", "Customer cart & order tracking", "Standard receipt generation"]',
      0
    ),
    (
      'plan-bistroq-pro',
      'app-bistroq',
      'professional',
      'Bistro Pro POS',
      1499,
      29,
      'monthly',
      25,
      '["Up to 3 restaurant branches", "Unlimited dining tables", "Real-Time Kitchen Display System (KDS)", "Order status push updates", "Sales analytics & peak hour insights", "Priority support"]',
      1
    ),
    (
      'plan-bistroq-enterprise',
      'app-bistroq',
      'enterprise',
      'Franchise Chain',
      3499,
      69,
      'monthly',
      9999,
      '["Multi-branch central management", "Franchise revenue splits", "Custom branded domain & app", "ERP & Accounting integration", "Dedicated onboarding specialist"]',
      0
    )
  `);

  // 5. Seed Demo Tenant: Acme Global Corp
  const demoOrgId = 'org-acme-global';
  await runQuery(`
    INSERT INTO organizations (id, name, slug, status, country, currency, billing_email)
    VALUES ('${demoOrgId}', 'Acme Global Technologies', 'acme-global', 'active', 'IN', 'INR', 'owner@acme.com')
  `);

  // Acme Owner
  await runQuery(`
    INSERT INTO users (id, organization_id, email, password_hash, name, role, is_verified, status)
    VALUES ('user-acme-owner', '${demoOrgId}', 'owner@acme.com', ?, 'Vikram Malhotra', 'owner', 1, 'active')
  `, [passwordHash]);

  // Acme Admin
  await runQuery(`
    INSERT INTO users (id, organization_id, email, password_hash, name, role, is_verified, status)
    VALUES ('user-acme-admin', '${demoOrgId}', 'admin@acme.com', ?, 'Priya Sharma', 'admin', 1, 'active')
  `, [passwordHash]);

  // Acme Employee
  await runQuery(`
    INSERT INTO users (id, organization_id, email, password_hash, name, role, is_verified, status)
    VALUES ('user-acme-employee', '${demoOrgId}', 'dev@acme.com', ?, 'Rahul Verma', 'employee', 1, 'active')
  `, [passwordHash]);

  // Acme Subscriptions: Subscribed to ETMS Professional and BistroQ Starter
  const etmsSubId = 'sub-acme-etms';
  const now = new Date();
  const nextMonth = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

  await runQuery(`
    INSERT INTO subscriptions (id, organization_id, application_id, plan_id, status, current_period_start, current_period_end, gateway)
    VALUES ('${etmsSubId}', '${demoOrgId}', 'app-etms', 'plan-etms-pro', 'active', ?, ?, 'razorpay_sim')
  `, [now.toISOString(), nextMonth.toISOString()]);

  // Entitlement for ETMS
  await runQuery(`
    INSERT INTO entitlements (id, organization_id, application_id, status, granted_at, expires_at)
    VALUES ('ent-acme-etms', '${demoOrgId}', 'app-etms', 'active', ?, ?)
  `, [now.toISOString(), nextMonth.toISOString()]);

  // Invoices for Acme
  await runQuery(`
    INSERT INTO invoices (id, organization_id, subscription_id, invoice_number, amount, currency, status, plan_name)
    VALUES ('inv-1001', '${demoOrgId}', '${etmsSubId}', 'INV-2026-001', 999, 'INR', 'paid', 'ETMS - Professional Plan')
  `);

  // Seed sample menu items for Acme's BistroQ
  await runQuery(`
    INSERT INTO bistroq_menu_items (id, organization_id, name, category, price, description, is_available)
    VALUES
    ('menu-1', '${demoOrgId}', 'Paneer Tikka Sizzler', 'Starters', 349, 'Cottage cheese cubes marinated in spiced yogurt and char-grilled with bell peppers', 1),
    ('menu-2', '${demoOrgId}', 'Truffle Mushroom Risotto', 'Mains', 499, 'Creamy Arborio rice with wild forest mushrooms, parmesan crisp, and black truffle oil', 1),
    ('menu-3', '${demoOrgId}', 'Artisanal Woodfired Margherita', 'Pizza', 429, 'San Marzano tomatoes, fresh buffalo mozzarella, hand-picked sweet basil', 1),
    ('menu-4', '${demoOrgId}', 'Belgian Chocolate Lava Cake', 'Desserts', 279, 'Warm chocolate molten cake served with Madagascar vanilla bean gelato', 1),
    ('menu-5', '${demoOrgId}', 'Passion Fruit Mint Spritzer', 'Beverages', 189, 'Sparkling mocktail infused with passion fruit puree and crushed garden mint', 1)
  `);

  // Seed sample orders for Acme's BistroQ
  await runQuery(`
    INSERT INTO bistroq_orders (id, organization_id, order_number, customer_name, table_number, total_amount, status, items_json)
    VALUES
    (
      'order-101', 
      '${demoOrgId}', 
      'ORD-801', 
      'Rajesh K.', 
      'Table 4', 
      848, 
      'preparing', 
      '[{"name":"Truffle Mushroom Risotto","qty":1,"price":499},{"name":"Paneer Tikka Sizzler","qty":1,"price":349}]'
    ),
    (
      'order-102', 
      '${demoOrgId}', 
      'ORD-802', 
      'Simran Kaur', 
      'Table 2', 
      618, 
      'ready', 
      '[{"name":"Artisanal Woodfired Margherita","qty":1,"price":429},{"name":"Passion Fruit Mint Spritzer","qty":1,"price":189}]'
    )
  `);

  // Seed initial Audit Log
  await runQuery(`
    INSERT INTO audit_logs (id, organization_id, user_id, user_email, action, resource_type, resource_id, ip_address, details_json)
    VALUES (
      'log-init-01',
      '${demoOrgId}',
      'user-acme-owner',
      'owner@acme.com',
      'TENANT_INITIALIZED',
      'ORGANIZATION',
      '${demoOrgId}',
      '127.0.0.1',
      '{"message":"Acme Global Technologies onboarded and subscribed to ETMS Professional."}'
    )
  `);

  console.log('Database schema and seeds successfully initialized!');
};

module.exports = {
  db,
  runQuery,
  getQuery,
  allQuery,
  initializeDatabase
};
