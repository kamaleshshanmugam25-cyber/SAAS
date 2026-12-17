let currentMenu = [];
let cart = [];
const urlParams = new URLSearchParams(window.location.search);
const ssoToken = urlParams.get('sso_token') || localStorage.getItem('saas_token');

// Initialize
document.addEventListener('DOMContentLoaded', () => {
  setupKitchenLink();
  setupEventListeners();
  loadMenu();
});

function setupKitchenLink() {
  if (ssoToken) {
    document.getElementById('kitchen-link').href = `kitchen.html?sso_token=${encodeURIComponent(ssoToken)}`;
  }
}

function setupEventListeners() {
  // Category tabs
  document.querySelectorAll('.category-chip').forEach(chip => {
    chip.addEventListener('click', (e) => {
      document.querySelectorAll('.category-chip').forEach(c => c.classList.remove('active'));
      e.target.classList.add('active');
      renderMenu(e.target.dataset.cat);
    });
  });

  // Cart Drawer toggles
  document.getElementById('open-cart-btn').addEventListener('click', () => {
    document.getElementById('cart-drawer').classList.add('open');
  });

  document.getElementById('close-cart-btn').addEventListener('click', () => {
    document.getElementById('cart-drawer').classList.remove('open');
  });

  // Submit Order
  document.getElementById('submit-order-btn').addEventListener('click', submitOrder);
}

async function loadMenu() {
  try {
    const res = await fetch(`/api/bistroq/menu${ssoToken ? '?sso_token=' + encodeURIComponent(ssoToken) : ''}`, {
      headers: ssoToken ? { 'x-sso-token': ssoToken } : {}
    });
    const data = await res.json();

    document.getElementById('loading-spinner').style.display = 'none';

    if (!data.success) {
      document.getElementById('menu-container').innerHTML = `
        <div style="text-align:center; padding:40px; color:#ef4444;">
          <h3>Access Denied</h3>
          <p>${data.error || 'Failed to load menu.'}</p>
        </div>
      `;
      return;
    }

    if (data.tenant) {
      document.getElementById('tenant-display').innerHTML = `<i class="fa-solid fa-shield"></i> ${data.tenant}`;
      document.getElementById('header-subtitle').textContent = `Menu & Orders for ${data.tenant}`;
    }

    currentMenu = data.items || [];
    document.getElementById('menu-grid').style.display = 'grid';
    renderMenu('all');

  } catch (err) {
    document.getElementById('loading-spinner').innerHTML = `<p style="color:#ef4444;">Could not load restaurant menu.</p>`;
  }
}

function renderMenu(category) {
  const grid = document.getElementById('menu-grid');
  const filtered = category === 'all' 
    ? currentMenu 
    : currentMenu.filter(item => item.category.toLowerCase() === category.toLowerCase());

  if (filtered.length === 0) {
    grid.innerHTML = `<div style="grid-column: 1/-1; text-align:center; padding: 40px; color:var(--text-muted);">No items found in this category.</div>`;
    return;
  }

  grid.innerHTML = filtered.map(item => `
    <div class="menu-card">
      <div>
        <span style="font-size:0.75rem; text-transform:uppercase; color:var(--primary); font-weight:700;">${item.category}</span>
        <h4 class="menu-title">${item.name}</h4>
        <p class="menu-desc">${item.description || 'Prepared fresh with premium ingredients by our chef.'}</p>
      </div>
      <div class="menu-footer">
        <span class="menu-price">₹${item.price}</span>
        <button class="add-btn" onclick="addToCart('${item.id}')">
          <i class="fa-solid fa-plus"></i> Add
        </button>
      </div>
    </div>
  `).join('');
}

function addToCart(itemId) {
  const item = currentMenu.find(i => i.id === itemId);
  if (!item) return;

  const existing = cart.find(c => c.id === itemId);
  if (existing) {
    existing.qty += 1;
  } else {
    cart.push({
      id: item.id,
      name: item.name,
      price: item.price,
      qty: 1
    });
  }

  updateCartUI();
  document.getElementById('cart-drawer').classList.add('open');
}

function updateCartUI() {
  const container = document.getElementById('cart-items-container');
  const countSpan = document.getElementById('cart-count');
  const totalSpan = document.getElementById('cart-total');

  const totalItems = cart.reduce((sum, item) => sum + item.qty, 0);
  const totalCost = cart.reduce((sum, item) => sum + (item.price * item.qty), 0);

  countSpan.textContent = totalItems;
  totalSpan.textContent = `₹${totalCost}`;

  if (cart.length === 0) {
    container.innerHTML = '<div style="text-align:center; padding:40px 0; color:var(--text-muted);">Your order is currently empty.</div>';
    return;
  }

  container.innerHTML = cart.map((item, idx) => `
    <div class="cart-item">
      <div>
        <div style="font-weight:700;">${item.name}</div>
        <div style="font-size:0.85rem; color:#fbbf24;">₹${item.price} x ${item.qty} = ₹${item.price * item.qty}</div>
      </div>
      <div style="display:flex; align-items:center; gap:8px;">
        <button onclick="changeQty(${idx}, -1)" style="padding:2px 8px; border-radius:4px; border:1px solid var(--border); background:var(--surface-light); color:white; cursor:pointer;">-</button>
        <span style="font-weight:600;">${item.qty}</span>
        <button onclick="changeQty(${idx}, 1)" style="padding:2px 8px; border-radius:4px; border:1px solid var(--border); background:var(--surface-light); color:white; cursor:pointer;">+</button>
      </div>
    </div>
  `).join('');
}

function changeQty(idx, delta) {
  if (!cart[idx]) return;
  cart[idx].qty += delta;
  if (cart[idx].qty <= 0) {
    cart.splice(idx, 1);
  }
  updateCartUI();
}

async function submitOrder() {
  if (cart.length === 0) {
    alert('Please add some items to your order first!');
    return;
  }

  const tableNumber = document.getElementById('table-select').value;
  const totalAmount = cart.reduce((sum, item) => sum + (item.price * item.qty), 0);

  try {
    const res = await fetch(`/api/bistroq/orders${ssoToken ? '?sso_token=' + encodeURIComponent(ssoToken) : ''}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(ssoToken ? { 'x-sso-token': ssoToken } : {})
      },
      body: JSON.stringify({
        customerName: 'Dine-in Guest',
        tableNumber,
        items: cart,
        totalAmount
      })
    });

    const data = await res.json();
    if (data.success) {
      alert(`🎉 Order ${data.order.orderNumber} placed for ${tableNumber}! Sent directly to the kitchen display.`);
      cart = [];
      updateCartUI();
      document.getElementById('cart-drawer').classList.remove('open');
    } else {
      alert(data.error || 'Failed to place order.');
    }
  } catch (e) {
    alert('Failed to connect with kitchen server.');
  }
}
