// Multi-Tenant SaaS Platform API Layer
const API_BASE = '/api';

const Auth = {
  getToken() {
    return localStorage.getItem('saas_token');
  },
  setToken(token) {
    localStorage.setItem('saas_token', token);
  },
  getUser() {
    try {
      return JSON.parse(localStorage.getItem('saas_user') || 'null');
    } catch {
      return null;
    }
  },
  setUser(user) {
    localStorage.setItem('saas_user', JSON.stringify(user));
  },
  getOrg() {
    try {
      return JSON.parse(localStorage.getItem('saas_org') || 'null');
    } catch {
      return null;
    }
  },
  setOrg(org) {
    localStorage.setItem('saas_org', JSON.stringify(org));
  },
  logout() {
    localStorage.removeItem('saas_token');
    localStorage.removeItem('saas_user');
    localStorage.removeItem('saas_org');
    window.location.href = '/login.html';
  },
  getCurrency() {
    return localStorage.getItem('saas_currency') || 'INR';
  },
  setCurrency(curr) {
    localStorage.setItem('saas_currency', curr);
    window.dispatchEvent(new CustomEvent('currencyChanged', { detail: { currency: curr } }));
  }
};

async function apiRequest(endpoint, options = {}) {
  const token = Auth.getToken();
  const headers = {
    'Content-Type': 'application/json',
    ...(token ? { 'Authorization': `Bearer ${token}` } : {}),
    ...(options.headers || {})
  };

  try {
    const res = await fetch(`${API_BASE}${endpoint}`, {
      ...options,
      headers
    });

    const data = await res.json().catch(() => ({ success: false, error: 'Malformed response' }));

    if (res.status === 401) {
      // Session expired or unauthorized
      if (!window.location.pathname.includes('login') && !window.location.pathname.includes('register') && !window.location.pathname.includes('marketplace') && window.location.pathname !== '/' && !window.location.pathname.includes('index.html')) {
        Auth.logout();
      }
    }

    return { ok: res.ok, status: res.status, data };
  } catch (err) {
    console.error(`API Error on [${endpoint}]:`, err);
    return { ok: false, status: 500, data: { success: false, error: 'Network error or server unreachable' } };
  }
}

function formatCurrency(amount, currency = null) {
  const curr = currency || Auth.getCurrency();
  if (curr === 'USD') {
    return `$${amount}`;
  }
  return `₹${amount}`;
}

function showToast(message, type = 'info') {
  let container = document.getElementById('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    container.className = 'toast-container';
    document.body.appendChild(container);
  }

  const toast = document.createElement('div');
  toast.className = 'toast';
  const icon = type === 'success' ? 'fa-circle-check' : (type === 'error' ? 'fa-triangle-exclamation' : 'fa-circle-info');
  const color = type === 'success' ? '#10b981' : (type === 'error' ? '#ef4444' : '#6366f1');

  toast.innerHTML = `
    <i class="fa-solid ${icon}" style="color: ${color}; font-size: 1.2rem;"></i>
    <div>${message}</div>
  `;

  container.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = '0';
    setTimeout(() => toast.remove(), 300);
  }, 4000);
}
