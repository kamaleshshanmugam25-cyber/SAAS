# OmniSaaS — Multi-Tenant SaaS Application Platform & Marketplace

> **Version**: 1.0  
> **Product Type**: Enterprise Multi-Tenant SaaS Control Plane  
> **Purpose**: Sell and manage access to your web applications for companies worldwide with automated subscriptions, tenant isolation, and single sign-on (SSO).

---

## 🌟 Key Capabilities Built

### 1. Multi-Tenant Architecture & Data Isolation
- **Strict Data Segregation**: Every resource (`organizations`, `users`, `subscriptions`, `invoices`, `orders`) is strictly partitioned by `organization_id`.
- **IDOR / BOLA Prevention**: Centralized backend middleware (`tenantContext`, `requireEntitlement`, `enforceTenantIsolation`) ensures that even if a user manipulates an ID in a request or URL, cross-tenant access is rejected with `403 Forbidden`.
- **Decoupled Control Plane vs. Application Plane**: The SaaS Platform acts as the control plane (auth, billing, entitlements), while each application remains independent and receives cryptographically signed SSO tokens.

### 2. Application Marketplace & Global Pricing
- **Global Currency Support**: Real-time currency switcher supporting **₹ INR** (Indian Rupee) and **$ USD** (US Dollar) for international clients.
- **Tiers & Plans**: Starter, Professional, and Enterprise plans with feature matrix, seat limits, and billing intervals.
- **Bundles**: Business All-In-One bundle uniting multiple web applications at discounted pricing.

### 3. Dynamic Application Onboarding ("Add New Project" Wizard)
- Allows you, the SaaS platform owner, to onboard and sell any future web application worldwide!
- Configure application title, category, slug, icon, pricing tiers (INR/USD), and launch hooks directly from the Super Admin panel without writing SQL migrations.

### 4. Enterprise Flagship Applications Out-of-the-Box
1. **ETMS (Employee Task & Project Management System)**:
   - Workforce sprint allocation, 0-100% dynamic progress sliders, daily In/Out attendance tracking, and burnout workload analytics.
   - Connected via secure SSO handshake.
2. **BistroQ (Restaurant Food Ordering & POS SaaS)**:
   - Contactless digital table menu, cart, dine-in table ordering, and real-time Kitchen Display System (KDS).
   - 100% tenant-isolated restaurant menus and kitchen queues.

### 5. Automated Billing & Subscription Lifecycle
- States: `trial` ➔ `active` ➔ `past_due` ➔ `cancelled` ➔ `expired`.
- Automatic entitlement provisioning and revocation upon payment or cancellation.
- Simulated payment checkout and asynchronous webhook receiver (`payment.failed`, `subscription.expired`).
- Invoice generation and receipts.

### 6. Role-Based Access Control (RBAC) & Security
- **Platform Super Admin**: Oversees all tenants, metrics (MRR, churn), suspends/reactivates accounts, onboards apps.
- **Organization Owner**: Purchases applications, manages subscription, invites administrators and employees.
- **Organization Admin**: Manages team members and operational application settings.
- **Employee**: Uses assigned applications within the organization's entitlement boundary.
- **Audit Logging**: Comprehensive, immutable security audit logging (`LOGIN_SUCCESS`, `SUBSCRIPTION_ACTIVATED`, `TENANT_SUSPENDED`, `APP_LAUNCHED`).

---

## 🚀 Quick Start Guide

### Prerequisites
- **Node.js** (v18+ or v20+)

### One-Click Launch (Windows)
Double-click `start.bat` (or execute `./start.ps1` in PowerShell).  
The server will start on port 4000 and automatically open:
👉 **`http://localhost:4000`**

### Manual Launch
```bash
cd backend
npm install
node server.js
```

---

## 🔑 Default Credentials

| Role | Email | Password | Access Area |
| :--- | :--- | :--- | :--- |
| 👑 **SaaS Super Admin** | `admin@saasplatform.com` | `Password123!` | [Admin Control Plane](http://localhost:4000/admin-dashboard.html) |
| 🏢 **Acme Global (Owner)** | `owner@acme.com` | `Password123!` | [Customer Portal](http://localhost:4000/customer-dashboard.html) |
| 🛠️ **Acme Global (Admin)** | `admin@acme.com` | `Password123!` | [Customer Portal](http://localhost:4000/customer-dashboard.html) |
| 👨‍💻 **Acme Global (Employee)**| `dev@acme.com` | `Password123!` | [Customer Portal](http://localhost:4000/customer-dashboard.html) |

*(Quick 1-click login pills are provided directly on the [Login Page](http://localhost:4000/login.html) for testing).*

---

## 🌍 How to Add a Future Project & Sell Worldwide

1. Log into the **[Super Admin Control Plane](http://localhost:4000/admin-dashboard.html)** using `admin@saasplatform.com`.
2. Click **"Onboard New Project"**.
3. Fill in:
   - **Application Name**: e.g., `CloudCRM`, `AI Analytics Hub`, `InvoiceFlow`
   - **Slug**: e.g., `cloudcrm`
   - **Category**: e.g., `CRM & Sales`, `AI Tools`
   - **Pricing Tiers**: Set Starter, Professional, and Enterprise prices in both ₹ INR and $ USD.
   - **Launch URL**: Your project URL or `/apps/cloudcrm/index.html`.
4. Click **"Publish Application to Live Marketplace"**.
5. The application is now instantly live on the global marketplace! Any customer worldwide can register their organization, choose their currency, subscribe, and launch the application.

---

## 🛡️ API Endpoints Reference

### Authentication
- `POST /api/auth/register` — Register new organization and owner account.
- `POST /api/auth/login` — Authenticate and receive JWT session.
- `GET /api/auth/me` — Retrieve active session, tenant info, and entitled applications.

### Marketplace & Subscriptions
- `GET /api/marketplace/apps` — Retrieve all active applications with pricing plans.
- `POST /api/subscriptions/checkout` — Subscribe organization to an application tier.
- `GET /api/subscriptions/my` — Retrieve tenant subscriptions.
- `POST /api/subscriptions/:id/cancel` — Cancel subscription & revoke application entitlement.
- `GET /api/subscriptions/invoices` — Retrieve invoices and receipts.
- `POST /api/subscriptions/webhook` — Process asynchronous payment gateway webhooks.

### Multi-Tenant Control & Launch
- `GET /api/apps/:slug/launch` — Validate entitlement and generate signed SSO handoff token.
- `GET /api/apps/sso/verify` — Verify SSO token from child applications.
- `GET /api/bistroq/menu` — Tenant-isolated restaurant menu.
- `POST /api/bistroq/orders` — Dine-in table ordering.
- `PATCH /api/bistroq/orders/:id/status` — Kitchen status management.

### Super Admin Control Plane
- `GET /api/admin/metrics` — Global MRR, active tenants, subscription counts.
- `GET /api/admin/tenants` — Search and manage tenant organizations.
- `POST /api/admin/tenants/:id/status` — Platform-wide tenant suspension or reactivation.
- `POST /api/admin/applications` — Onboard new project to the marketplace.
- `GET /api/admin/audit-logs` — Immutable platform audit trail.
