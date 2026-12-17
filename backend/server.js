require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const { initializeDatabase } = require('./config/database');

const app = express();
const PORT = process.env.PORT || 4000;

// Security & Parsing Middlewares
app.use(cors({
  origin: '*',
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'x-sso-token']
}));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Serve SaaS Platform Frontend UI
const frontendDir = path.resolve(__dirname, '../frontend');
app.use(express.static(frontendDir));

// Serve Integrated Downstream Applications (Data Plane)
const appsDir = path.resolve(__dirname, '../apps');
app.use('/apps', express.static(appsDir));

// System Health Check
app.get('/api/health', (req, res) => {
  res.json({
    status: 'healthy',
    timestamp: new Date().toISOString(),
    service: 'Multi-Tenant SaaS Application Platform Control Plane',
    version: '1.0.0',
    multiTenancy: 'active'
  });
});

// API Route Mounts
app.use('/api/auth', require('./routes/auth'));
app.use('/api/marketplace', require('./routes/marketplace'));
app.use('/api/subscriptions', require('./routes/subscriptions'));
app.use('/api/tenants', require('./routes/tenants'));
app.use('/api/admin', require('./routes/admin'));
app.use('/api/apps', require('./routes/launch'));
app.use('/api/bistroq', require('./routes/bistroq'));

// Global Error Handler
app.use((err, req, res, next) => {
  console.error('Unhandled Server Error:', err);
  res.status(500).json({
    success: false,
    error: 'Internal Server Error',
    message: err.message
  });
});

// Fallback for HTML routing
app.get('*', (req, res, next) => {
  if (req.url.startsWith('/api') || req.url.startsWith('/apps')) {
    return next();
  }
  res.sendFile(path.join(frontendDir, 'index.html'));
});

// Initialize database & Start server
initializeDatabase().then(() => {
  app.listen(PORT, () => {
    console.log('\n=============================================================');
    console.log(`🚀 Multi-Tenant SaaS Platform is LIVE on http://localhost:${PORT}`);
    console.log('=============================================================');
    console.log(`🌐 Public Landing Page:      http://localhost:${PORT}/index.html`);
    console.log(`🛒 Application Marketplace:  http://localhost:${PORT}/marketplace.html`);
    console.log(`🔐 Customer Sign In:         http://localhost:${PORT}/login.html`);
    console.log(`📊 Customer Dashboard:       http://localhost:${PORT}/customer-dashboard.html`);
    console.log(`⚡ Super Admin Panel:        http://localhost:${PORT}/admin-dashboard.html`);
    console.log(`🍽️ BistroQ Restaurant App:   http://localhost:${PORT}/apps/bistroq/index.html`);
    console.log('=============================================================');
    console.log('Default Credentials:');
    console.log('  👑 SaaS Super Admin: admin@saasplatform.com / Password123!');
    console.log('  🏢 Demo Tenant:      owner@acme.com         / Password123!');
    console.log('=============================================================\n');
  });
}).catch(err => {
  console.error('Fatal initialization error:', err);
  process.exit(1);
});
