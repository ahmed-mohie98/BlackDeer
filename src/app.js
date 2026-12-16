import {
  DEFAULT_SHIPPING_CONFIG,
  EGYPT_GOVERNORATES,
  EGYPT_PHONE_REGEX,
  HOODIE_MODELS,
  ORDER_STATUSES,
  PAYMENT_METHODS,
  SIZE_GUIDE,
  formatEgp,
  normalizeEgyptianPhone,
} from './catalog.js';
import {
  ADMIN_EMAIL,
  buildWhatsAppOrderMessage,
  buildWhatsAppOrderUrl,
  deleteOrderRecord,
  fetchAllOrders,
  fetchShippingConfig,
  isFirebaseConfigured,
  loadCartItems,
  loadPendingOrderDraft,
  logOut,
  saveCartItems,
  saveShippingConfig,
  signInWithGoogle,
  submitOrderBooking,
  subscribeToAuth,
  updateOrderStatus,
} from './firebase-client.js';

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const state = {
  filter: 'All',
  activeCardColors: Object.fromEntries(
    HOODIE_MODELS.map((m) => [m.id, m.primaryColor])
  ),
  failedImages: {},
  fit: {
    heightCm: 177,
    weightKg: 78,
    preference: 'Standard',
    recommendedSize: 'L',
  },
  shippingConfig: { ...DEFAULT_SHIPPING_CONFIG },
  cart: [],
  cartDrawerOpen: false,
  addItemPanelOpen: true,
  itemBuilder: {
    modelId: HOODIE_MODELS[0].id,
    color: HOODIE_MODELS[0].primaryColor,
    size: 'L',
    quantity: 1,
  },
  orderForm: {
    fullName: '',
    phone: '',
    governorate: 'Cairo',
    address: '',
    paymentMethod: PAYMENT_METHODS[0].id,
    notes: '',
  },
  errors: {},
  submitting: false,
  confirmedReceipt: null,
  quickView: {
    isOpen: false,
    product: null,
    color: HOODIE_MODELS[0].primaryColor,
    size: 'L',
    quantity: 1,
    imageFailed: false,
  },
  admin: {
    isOpen: false,
    authReady: false,
    user: null,
    orders: [],
    loadingOrders: false,
    statusFilter: 'All',
    errorMessage: null,
    savingShipping: false,
  },
  toastTimer: null,
};

function scrollToSection(id) {
  const target = document.getElementById(id);
  if (target) {
    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

function showToast(message) {
  const banner = document.getElementById('toast-banner');
  const textEl = document.getElementById('toast-message');
  if (!banner || !textEl) return;

  textEl.textContent = message;
  banner.hidden = false;

  if (state.toastTimer) {
    window.clearTimeout(state.toastTimer);
  }
  state.toastTimer = window.setTimeout(() => {
    banner.hidden = true;
  }, 3400);
}

function getBuilderProduct() {
  return (
    HOODIE_MODELS.find((m) => m.id === state.itemBuilder.modelId) ||
    HOODIE_MODELS[0]
  );
}

function getActiveColorOption(product, desiredColor) {
  return (
    product.colors.find((c) => c.name === desiredColor) || product.colors[0]
  );
}

function getPaymentMethodInfo(methodId) {
  return (
    PAYMENT_METHODS.find((m) => m.id === methodId) || PAYMENT_METHODS[0]
  );
}

/* ---------------- Cart Management ---------------- */
function getCartMetrics() {
  const totalQuantity = state.cart.reduce((sum, item) => sum + item.quantity, 0);
  const subtotalAmount = state.cart.reduce(
    (sum, item) => sum + item.unitPrice * item.quantity,
    0
  );
  const { flatShippingFeeEgp, freeShippingMinQty } = state.shippingConfig;
  const qualifiesFree = totalQuantity >= freeShippingMinQty;
  const shippingFee =
    totalQuantity === 0 ? 0 : qualifiesFree ? 0 : flatShippingFeeEgp;
  const totalAmount = subtotalAmount + shippingFee;

  return {
    totalQuantity,
    subtotalAmount,
    shippingFee,
    totalAmount,
    qualifiesFree,
    freeShippingMinQty,
    flatShippingFeeEgp,
  };
}

function persistAndRefreshCart() {
  saveCartItems(state.cart);
  if (state.cart.length > 0 && state.errors.cart) {
    delete state.errors.cart;
    renderValidationErrors();
  }
  if (state.cart.length === 0) {
    state.addItemPanelOpen = true;
  }
  renderHeaderCartBadge();
  renderCheckoutCart();
  renderOrderCalculator();
  if (state.cartDrawerOpen) {
    renderCartDrawer();
  }
}

function addItemToCart(modelId, color, size, quantity = 1) {
  const product = HOODIE_MODELS.find((m) => m.id === modelId);
  if (!product) return false;

  const colorObj = getActiveColorOption(product, color);
  const validSize = ['M', 'L', 'XL', 'XXL'].includes(size) ? size : 'L';
  const qtyToAdd = Math.max(1, Math.min(10, Math.round(Number(quantity) || 1)));
  const key = `${product.id}__${colorObj.name}__${validSize}`;

  const existing = state.cart.find((item) => item.key === key);
  if (existing) {
    existing.quantity = Math.min(10, existing.quantity + qtyToAdd);
  } else {
    if (state.cart.length >= 20) {
      showToast('Cart limit reached (up to 20 line items per order).');
      return false;
    }
    state.cart.push({
      key,
      modelId: product.id,
      model: product.name,
      color: colorObj.name,
      size: validSize,
      quantity: qtyToAdd,
      unitPrice: product.priceEgp,
      imageUrl: colorObj.imageUrl,
    });
  }

  state.confirmedReceipt = null;
  renderReceiptView();
  persistAndRefreshCart();
  return true;
}

function updateCartItemQty(itemKey, delta) {
  const item = state.cart.find((entry) => entry.key === itemKey);
  if (!item) return;

  const nextQty = item.quantity + delta;
  if (nextQty <= 0) {
    state.cart = state.cart.filter((entry) => entry.key !== itemKey);
  } else {
    item.quantity = Math.min(10, nextQty);
  }
  persistAndRefreshCart();
}

function removeCartItem(itemKey) {
  state.cart = state.cart.filter((entry) => entry.key !== itemKey);
  persistAndRefreshCart();
}

function renderHeaderCartBadge() {
  const { totalQuantity } = getCartMetrics();
  const badgeEl = document.getElementById('header-cart-count');
  if (badgeEl) {
    badgeEl.textContent = String(totalQuantity);
  }
}

/* ---------------- Cart Drawer ---------------- */
function openCartDrawer() {
  state.cartDrawerOpen = true;
  const drawer = document.getElementById('cart-drawer');
  if (drawer) {
    drawer.hidden = false;
    document.body.style.overflow = 'hidden';
  }
  renderCartDrawer();
}

function closeCartDrawer() {
  state.cartDrawerOpen = false;
  const drawer = document.getElementById('cart-drawer');
  if (drawer) drawer.hidden = true;
  if (!state.quickView.isOpen && !state.admin.isOpen) {
    document.body.style.overflow = '';
  }
}

function renderCartDrawer() {
  if (!state.cartDrawerOpen) return;
  const titleEl = document.getElementById('cart-drawer-title');
  const bodyEl = document.getElementById('cart-drawer-body');
  if (!bodyEl) return;

  const metrics = getCartMetrics();
  if (titleEl) {
    titleEl.textContent = `Your Bag (${metrics.totalQuantity} ${metrics.totalQuantity === 1 ? 'item' : 'items'})`;
  }

  if (state.cart.length === 0) {
    bodyEl.innerHTML = `
      <div class="cart-drawer-empty">
        <p style="font-size: 16px; font-weight: 600; color: var(--ink);">
          Your cart is currently empty
        </p>
        <p style="font-size: 13px; color: var(--slate); max-width: 32ch;">
          Explore the winter hoodie collection and add one or more colors and sizes to get started.
        </p>
        <button type="button" id="cart-browse-btn" class="btn btn-gold" style="padding: 12px 20px; min-height: 44px; font-size: 13px; margin-top: 8px;">
          Browse Collection
        </button>
      </div>
    `;
    document
      .getElementById('cart-browse-btn')
      ?.addEventListener('click', () => {
        closeCartDrawer();
        scrollToSection('collection');
      });
    return;
  }

  const itemsHtml = state.cart
    .map(
      (item) => `
      <div class="cart-item-row">
        <div class="cart-item-main">
          <img
            src="${escapeHtml(item.imageUrl)}"
            alt="${escapeHtml(item.model)} in ${escapeHtml(item.color)}"
            referrerpolicy="no-referrer"
            class="cart-item-thumb"
          />
          <div class="cart-item-info">
            <p class="cart-item-title">${escapeHtml(item.model)}</p>
            <p class="cart-item-meta">${escapeHtml(item.color)} · Size <span class="font-mono">${escapeHtml(item.size)}</span></p>
            <p class="cart-item-meta font-mono">${escapeHtml(formatEgp(item.unitPrice))} each</p>
          </div>
        </div>

        <div class="cart-item-controls">
          <div class="qty-stepper qty-stepper--sm">
            <button type="button" data-cart-dec="${escapeHtml(item.key)}" class="qty-btn" aria-label="Decrease quantity of ${escapeHtml(item.model)}">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M5 12h14"></path>
              </svg>
            </button>
            <span class="qty-value">${item.quantity}</span>
            <button type="button" data-cart-inc="${escapeHtml(item.key)}" class="qty-btn" aria-label="Increase quantity of ${escapeHtml(item.model)}">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M5 12h14"></path>
                <path d="M12 5v14"></path>
              </svg>
            </button>
          </div>

          <span class="cart-item-subtotal">${escapeHtml(formatEgp(item.unitPrice * item.quantity))}</span>

          <button type="button" data-cart-remove="${escapeHtml(item.key)}" class="cart-remove-btn" aria-label="Remove ${escapeHtml(item.model)}">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M3 6h18"></path>
              <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"></path>
              <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"></path>
            </svg>
          </button>
        </div>
      </div>
    `
    )
    .join('');

  bodyEl.innerHTML = `
    <div style="display: flex; flex-direction: column; gap: 10px;">
      ${itemsHtml}
    </div>

    <div class="cart-drawer-footer">
      <div class="cart-drawer-totals">
        <div class="cart-drawer-total-row">
          <span>Cart Subtotal (${metrics.totalQuantity} pcs)</span>
          <span class="font-mono tabular-nums" style="color: var(--ink); font-weight: 600;">
            ${escapeHtml(formatEgp(metrics.subtotalAmount))}
          </span>
        </div>
        <div class="cart-drawer-total-row">
          <span>Shipping (${metrics.qualifiesFree ? 'Free Unlocked' : 'Standard Flat'})</span>
          <span class="font-mono tabular-nums" style="color: var(--ink); font-weight: 600;">
            ${metrics.shippingFee === 0 ? 'FREE' : escapeHtml(formatEgp(metrics.shippingFee))}
          </span>
        </div>
        <div class="cart-drawer-total-row cart-drawer-grand">
          <span>Estimated Total</span>
          <span class="font-mono tabular-nums">
            ${escapeHtml(formatEgp(metrics.totalAmount))}
          </span>
        </div>
      </div>

      <p style="font-size: 12px; color: var(--teal-dark); font-weight: 500;">
        ${
          metrics.qualifiesFree
            ? 'Complimentary shipping unlocked for your cart.'
            : `Add ${metrics.freeShippingMinQty - metrics.totalQuantity} more hoodie${metrics.freeShippingMinQty - metrics.totalQuantity === 1 ? '' : 's'} for free shipping.`
        }
      </p>

      <div style="display: flex; flex-direction: column; gap: 8px;">
        <button type="button" id="cart-checkout-btn" class="btn btn-gold" style="width: 100%; padding: 14px 20px; min-height: 46px; font-size: 14px;">
          Proceed to Checkout · ${escapeHtml(formatEgp(metrics.totalAmount))}
        </button>
        <button type="button" id="cart-continue-btn" class="btn btn-secondary-light" style="width: 100%; padding: 12px 16px; min-height: 42px; font-size: 13px;">
          Add More Hoodies
        </button>
      </div>
    </div>
  `;

  bodyEl.querySelectorAll('[data-cart-dec]').forEach((btn) => {
    btn.addEventListener('click', () => {
      updateCartItemQty(btn.getAttribute('data-cart-dec'), -1);
    });
  });
  bodyEl.querySelectorAll('[data-cart-inc]').forEach((btn) => {
    btn.addEventListener('click', () => {
      updateCartItemQty(btn.getAttribute('data-cart-inc'), 1);
    });
  });
  bodyEl.querySelectorAll('[data-cart-remove]').forEach((btn) => {
    btn.addEventListener('click', () => {
      removeCartItem(btn.getAttribute('data-cart-remove'));
    });
  });

  document
    .getElementById('cart-checkout-btn')
    ?.addEventListener('click', () => {
      closeCartDrawer();
      scrollToSection('order-booking');
    });

  document
    .getElementById('cart-continue-btn')
    ?.addEventListener('click', () => {
      closeCartDrawer();
      scrollToSection('collection');
    });
}

/* ---------------- Product Grid ---------------- */
function renderProductGrid() {
  const grid = document.getElementById('product-grid');
  if (!grid) return;

  const filtered =
    state.filter === 'All'
      ? HOODIE_MODELS
      : HOODIE_MODELS.filter((item) => item.availability === state.filter);

  grid.innerHTML = filtered
    .map((product) => {
      const currentColorName =
        state.activeCardColors[product.id] || product.primaryColor;
      const colorObj = getActiveColorOption(product, currentColorName);
      const imageKey = `${product.id}-${colorObj.name}`;
      const imageFailed = Boolean(state.failedImages[imageKey]);
      const availabilityClass =
        product.availability === 'In Stock'
          ? 'availability-in-stock'
          : 'availability-limited';

      const swatchesHtml = product.colors
        .map((c) => {
          const isSelected = c.name === colorObj.name;
          return `
            <button
              type="button"
              data-action="card-swatch"
              data-model-id="${escapeHtml(product.id)}"
              data-color="${escapeHtml(c.name)}"
              aria-label="Select ${escapeHtml(c.name)}"
              aria-pressed="${isSelected ? 'true' : 'false'}"
              title="${escapeHtml(c.name)}"
              class="swatch-btn ${isSelected ? 'is-selected' : ''}"
              style="background-color: ${escapeHtml(c.hex)};"
            ></button>
          `;
        })
        .join('');

      const mediaHtml = !imageFailed
        ? `<img
            src="${escapeHtml(colorObj.imageUrl)}"
            alt="${escapeHtml(product.name)} in ${escapeHtml(colorObj.name)}"
            referrerpolicy="no-referrer"
            data-image-key="${escapeHtml(imageKey)}"
            class="product-thumb-img"
          />`
        : `<div class="media-fallback media-fallback--light">
            <span style="font-size: 16px; font-weight: 600;">${escapeHtml(product.name)}</span>
            <span style="font-size: 12px; color: var(--slate); margin-top: 4px;">${escapeHtml(colorObj.name)}</span>
          </div>`;

      return `
        <article class="product-card">
          <button
            type="button"
            data-action="quick-view"
            data-model-id="${escapeHtml(product.id)}"
            aria-label="Quick view ${escapeHtml(product.name)}"
            class="product-thumb-btn"
          >
            ${mediaHtml}
          </button>

          <div class="product-body">
            <div class="product-meta-row">
              <div class="product-meta-left">
                <span class="${availabilityClass}">${escapeHtml(product.availability)}</span>
                <span class="meta-dot" aria-hidden="true">·</span>
                <span class="meta-muted">Sizes M – XXL</span>
              </div>
              <span class="meta-muted">${escapeHtml(product.shippingNote)}</span>
            </div>

            <div class="product-title-row">
              <h3 class="product-title">
                <button
                  type="button"
                  data-action="quick-view"
                  data-model-id="${escapeHtml(product.id)}"
                  class="product-title-btn"
                >
                  ${escapeHtml(product.name)}
                </button>
              </h3>
              <span class="product-price">${escapeHtml(formatEgp(product.priceEgp))}</span>
            </div>

            <p class="product-fabric">${escapeHtml(product.fabricSpec)}</p>
            <p class="product-desc">${escapeHtml(product.shortDescription)}</p>

            <div class="product-footer">
              <div class="swatch-row">
                <div class="swatch-group" role="group" aria-label="Color options for ${escapeHtml(product.name)}">
                  ${swatchesHtml}
                </div>
                <span class="swatch-label">${escapeHtml(colorObj.name)}</span>
              </div>

              <div class="card-actions">
                <button
                  type="button"
                  data-action="quick-view"
                  data-model-id="${escapeHtml(product.id)}"
                  class="btn btn-secondary-light card-action-btn"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"></path>
                    <circle cx="12" cy="12" r="3"></circle>
                  </svg>
                  <span>Quick View</span>
                </button>

                <button
                  type="button"
                  data-action="add-to-cart"
                  data-model-id="${escapeHtml(product.id)}"
                  class="btn btn-gold card-action-btn"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"></path>
                    <path d="M3 6h18"></path>
                    <path d="M16 10a4 4 0 0 1-8 0"></path>
                  </svg>
                  <span>Add to Cart</span>
                </button>
              </div>
            </div>
          </div>
        </article>
      `;
    })
    .join('');

  grid.querySelectorAll('img[data-image-key]').forEach((imgEl) => {
    imgEl.addEventListener('error', () => {
      const key = imgEl.getAttribute('data-image-key');
      if (key) {
        state.failedImages[key] = true;
        renderProductGrid();
      }
    });
  });
}

/* ---------------- Size Guide & Fit Finder ---------------- */
function computeRecommendedSize() {
  const { heightCm, weightKg, preference } = state.fit;
  let score = 0;
  if (heightCm >= 186 || weightKg >= 96) {
    score = 3;
  } else if (heightCm >= 180 || weightKg >= 84) {
    score = 2;
  } else if (heightCm >= 173 || weightKg >= 72) {
    score = 1;
  }
  if (preference === 'Relaxed' && score < 3) {
    score += 1;
  }
  const sizes = ['M', 'L', 'XL', 'XXL'];
  state.fit.recommendedSize = sizes[score] || 'L';
}

function renderSizeGuide() {
  computeRecommendedSize();
  const tbody = document.getElementById('size-guide-tbody');
  if (tbody) {
    tbody.innerHTML = SIZE_GUIDE.map((row) => {
      const isMatch = row.size === state.fit.recommendedSize;
      return `
        <tr class="${isMatch ? 'is-match' : ''}">
          <td class="size-code">
            <span>${escapeHtml(row.size)}</span>
            ${isMatch ? '<span class="match-label">Match</span>' : ''}
          </td>
          <td class="font-mono tabular-nums">${escapeHtml(row.heightCm)}</td>
          <td class="font-mono tabular-nums">${escapeHtml(row.weightKg)}</td>
          <td class="font-mono tabular-nums text-right" style="color: var(--slate);">${row.chestCm} cm</td>
          <td class="font-mono tabular-nums text-right" style="color: var(--slate);">${row.lengthCm} cm</td>
        </tr>
      `;
    }).join('');
  }

  const heightValEl = document.getElementById('fit-height-val');
  const weightValEl = document.getElementById('fit-weight-val');
  const recSizeEl = document.getElementById('fit-recommended-size');
  const applyLabelEl = document.getElementById('fit-apply-label');

  if (heightValEl) heightValEl.textContent = `${state.fit.heightCm} cm`;
  if (weightValEl) weightValEl.textContent = `${state.fit.weightKg} kg`;
  if (recSizeEl) recSizeEl.textContent = state.fit.recommendedSize;
  if (applyLabelEl) {
    applyLabelEl.textContent = `Apply Size ${state.fit.recommendedSize}`;
  }

  document.querySelectorAll('#fit-pref-group .fit-pref-btn').forEach((btn) => {
    const pref = btn.getAttribute('data-pref');
    btn.classList.toggle('is-active', pref === state.fit.preference);
  });
}

/* ---------------- Quick View Modal ---------------- */
function openQuickView(modelId, colorOverride) {
  const product = HOODIE_MODELS.find((m) => m.id === modelId);
  if (!product) return;

  const chosenColor =
    colorOverride || state.activeCardColors[product.id] || product.primaryColor;
  state.quickView = {
    isOpen: true,
    product,
    color: chosenColor,
    size: state.itemBuilder.size || 'L',
    quantity: 1,
    imageFailed: false,
  };
  renderQuickViewModal();
  const modal = document.getElementById('quick-view-modal');
  if (modal) {
    modal.hidden = false;
    document.body.style.overflow = 'hidden';
    const closeBtn = document.getElementById('modal-close-btn');
    if (closeBtn) closeBtn.focus();
  }
}

function closeQuickView() {
  state.quickView.isOpen = false;
  const modal = document.getElementById('quick-view-modal');
  if (modal) modal.hidden = true;
  if (!state.admin.isOpen && !state.cartDrawerOpen) {
    document.body.style.overflow = '';
  }
}

function renderQuickViewModal() {
  const { product, color, size, quantity, imageFailed } = state.quickView;
  if (!product) return;

  const colorObj = getActiveColorOption(product, color);
  const imgEl = document.getElementById('modal-product-img');
  const fallbackEl = document.getElementById('modal-image-fallback');
  const fallbackNameEl = document.getElementById('modal-fallback-name');
  const fallbackColorEl = document.getElementById('modal-fallback-color');

  if (imgEl && fallbackEl) {
    if (!imageFailed) {
      imgEl.src = colorObj.imageUrl;
      imgEl.alt = `${product.name} — ${colorObj.name}`;
      imgEl.hidden = false;
      fallbackEl.hidden = true;
    } else {
      imgEl.hidden = true;
      fallbackEl.hidden = false;
      if (fallbackNameEl) fallbackNameEl.textContent = product.name;
      if (fallbackColorEl) fallbackColorEl.textContent = colorObj.name;
    }
  }

  const setText = (id, value) => {
    const el = document.getElementById(id);
    if (el) el.textContent = value;
  };

  setText('modal-fabric-spec', product.fabricSpec);
  setText('modal-short-desc', product.shortDescription);
  setText('modal-shipping-note', product.shippingNote);
  setText('quick-view-title', product.name);
  setText('modal-price', formatEgp(product.priceEgp));
  setText('modal-color-label', colorObj.name);
  setText('modal-qty-display', String(quantity));
  setText(
    'modal-select-order-label',
    `Add to Cart (${colorObj.name} · ${size} × ${quantity})`
  );

  const availEl = document.getElementById('modal-availability');
  if (availEl) {
    availEl.textContent = product.availability;
    availEl.className =
      product.availability === 'In Stock'
        ? 'availability-in-stock'
        : 'availability-limited';
  }

  const colorListEl = document.getElementById('modal-color-list');
  if (colorListEl) {
    colorListEl.innerHTML = product.colors
      .map((c) => {
        const active = c.name === colorObj.name;
        return `
          <button
            type="button"
            data-modal-color="${escapeHtml(c.name)}"
            class="modal-color-btn ${active ? 'is-active' : ''}"
          >
            <span class="color-dot" style="background-color: ${escapeHtml(c.hex)};"></span>
            <span>${escapeHtml(c.name)}</span>
          </button>
        `;
      })
      .join('');
  }

  const sizeListEl = document.getElementById('modal-size-list');
  if (sizeListEl) {
    sizeListEl.innerHTML = product.sizes
      .map((sz) => {
        const active = sz === size;
        return `
          <button
            type="button"
            data-modal-size="${escapeHtml(sz)}"
            class="size-choice-btn ${active ? 'is-active' : ''}"
          >
            ${escapeHtml(sz)}
          </button>
        `;
      })
      .join('');
  }

  const tbodyEl = document.getElementById('modal-size-tbody');
  if (tbodyEl) {
    tbodyEl.innerHTML = SIZE_GUIDE.map((row) => {
      const active = row.size === size;
      return `
        <tr data-modal-size-row="${escapeHtml(row.size)}" class="${active ? 'is-active' : ''}">
          <td class="font-mono" style="font-weight: 600; color: var(--ink);">${escapeHtml(row.size)}</td>
          <td class="font-mono tabular-nums" style="color: var(--slate);">${escapeHtml(row.heightCm)}</td>
          <td class="font-mono tabular-nums" style="color: var(--slate);">${escapeHtml(row.weightKg)}</td>
          <td class="font-mono tabular-nums text-right" style="color: var(--ink);">${row.chestCm} / ${row.lengthCm} cm</td>
        </tr>
      `;
    }).join('');
  }
}

/* ---------------- Checkout Cart, Payment Methods & Real-Time Price Calculator ---------------- */
function populateOrderSelects() {
  const modelSelect = document.getElementById('order-model');
  if (modelSelect) {
    modelSelect.innerHTML = HOODIE_MODELS.map(
      (m) =>
        `<option value="${escapeHtml(m.id)}">${escapeHtml(m.name)} — ${escapeHtml(formatEgp(m.priceEgp))}</option>`
    ).join('');
  }

  const govSelect = document.getElementById('order-governorate');
  if (govSelect) {
    govSelect.innerHTML = EGYPT_GOVERNORATES.map(
      (gov) => `<option value="${escapeHtml(gov)}">${escapeHtml(gov)}</option>`
    ).join('');
    govSelect.value = state.orderForm.governorate;
  }
}

function syncOrderColorOptions() {
  const product = getBuilderProduct();
  const colorSelect = document.getElementById('order-color');
  const activeColor = getActiveColorOption(product, state.itemBuilder.color);
  state.itemBuilder.color = activeColor.name;

  if (colorSelect) {
    colorSelect.innerHTML = product.colors
      .map(
        (c) =>
          `<option value="${escapeHtml(c.name)}">${escapeHtml(c.name)}</option>`
      )
      .join('');
    colorSelect.value = activeColor.name;
  }
}

function renderPaymentMethods() {
  const groupEl = document.getElementById('order-payment-group');
  const instructionsEl = document.getElementById('payment-instructions-box');
  const activeMethod = getPaymentMethodInfo(state.orderForm.paymentMethod);

  if (groupEl) {
    groupEl.innerHTML = PAYMENT_METHODS.map((method) => {
      const selected = method.id === activeMethod.id;
      return `
        <button
          type="button"
          role="radio"
          aria-checked="${selected ? 'true' : 'false'}"
          data-payment-method="${escapeHtml(method.id)}"
          class="payment-method-card ${selected ? 'is-selected' : ''}"
        >
          <div class="payment-method-top">
            <span class="payment-radio-dot" aria-hidden="true"></span>
            <span class="payment-method-title">${escapeHtml(method.shortLabel)}</span>
          </div>
          <span class="payment-method-desc">${escapeHtml(method.description)}</span>
        </button>
      `;
    }).join('');
  }

  if (instructionsEl) {
    instructionsEl.innerHTML = `<strong>${escapeHtml(activeMethod.label)}:</strong> ${escapeHtml(activeMethod.instructions)}`;
  }
}

function renderCheckoutCart() {
  const listEl = document.getElementById('checkout-cart-list');
  const countLabelEl = document.getElementById('checkout-cart-count-label');
  const panelEl = document.getElementById('checkout-add-item-panel');
  const toggleBtn = document.getElementById('toggle-add-item-btn');
  const { totalQuantity } = getCartMetrics();

  if (countLabelEl) {
    countLabelEl.textContent = `${totalQuantity} ${totalQuantity === 1 ? 'piece' : 'pieces'}`;
  }

  const showPanel = state.cart.length === 0 || state.addItemPanelOpen;
  if (panelEl) panelEl.hidden = !showPanel;
  if (toggleBtn) {
    toggleBtn.textContent = showPanel ? 'Hide Builder' : '+ Add Hoodie';
    toggleBtn.hidden = state.cart.length === 0;
  }

  if (!listEl) return;

  if (state.cart.length === 0) {
    listEl.innerHTML = `
      <div class="cart-empty-inline">
        No hoodies in your cart yet. Pick a model, color, and size below to add your first item.
      </div>
    `;
    return;
  }

  listEl.innerHTML = state.cart
    .map(
      (item) => `
      <div class="cart-item-row">
        <div class="cart-item-main">
          <img
            src="${escapeHtml(item.imageUrl)}"
            alt="${escapeHtml(item.model)} in ${escapeHtml(item.color)}"
            referrerpolicy="no-referrer"
            class="cart-item-thumb"
          />
          <div class="cart-item-info">
            <p class="cart-item-title">${escapeHtml(item.model)}</p>
            <p class="cart-item-meta">${escapeHtml(item.color)} · Size <span class="font-mono">${escapeHtml(item.size)}</span> · ${escapeHtml(formatEgp(item.unitPrice))}</p>
          </div>
        </div>

        <div class="cart-item-controls">
          <div class="qty-stepper qty-stepper--sm">
            <button type="button" data-checkout-dec="${escapeHtml(item.key)}" class="qty-btn" aria-label="Decrease quantity of ${escapeHtml(item.model)}">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M5 12h14"></path>
              </svg>
            </button>
            <span class="qty-value">${item.quantity}</span>
            <button type="button" data-checkout-inc="${escapeHtml(item.key)}" class="qty-btn" aria-label="Increase quantity of ${escapeHtml(item.model)}">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M5 12h14"></path>
                <path d="M12 5v14"></path>
              </svg>
            </button>
          </div>

          <span class="cart-item-subtotal">${escapeHtml(formatEgp(item.unitPrice * item.quantity))}</span>

          <button type="button" data-checkout-remove="${escapeHtml(item.key)}" class="cart-remove-btn" aria-label="Remove ${escapeHtml(item.model)}">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M3 6h18"></path>
              <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"></path>
              <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"></path>
            </svg>
          </button>
        </div>
      </div>
    `
    )
    .join('');

  listEl.querySelectorAll('[data-checkout-dec]').forEach((btn) => {
    btn.addEventListener('click', () => {
      updateCartItemQty(btn.getAttribute('data-checkout-dec'), -1);
    });
  });
  listEl.querySelectorAll('[data-checkout-inc]').forEach((btn) => {
    btn.addEventListener('click', () => {
      updateCartItemQty(btn.getAttribute('data-checkout-inc'), 1);
    });
  });
  listEl.querySelectorAll('[data-checkout-remove]').forEach((btn) => {
    btn.addEventListener('click', () => {
      removeCartItem(btn.getAttribute('data-checkout-remove'));
    });
  });
}

function renderOrderCalculator() {
  const product = getBuilderProduct();
  const colorObj = getActiveColorOption(product, state.itemBuilder.color);
  const { quantity: builderQty, size: builderSize } = state.itemBuilder;
  const { governorate } = state.orderForm;
  const paymentMethodObj = getPaymentMethodInfo(state.orderForm.paymentMethod);

  const metrics = getCartMetrics();

  // Sync Item Builder Controls
  const modelSelect = document.getElementById('order-model');
  if (modelSelect) modelSelect.value = product.id;

  const colorSelect = document.getElementById('order-color');
  if (colorSelect) colorSelect.value = colorObj.name;

  const govSelect = document.getElementById('order-governorate');
  if (govSelect) govSelect.value = governorate;

  document.querySelectorAll('#order-size-group .size-choice-btn').forEach((btn) => {
    btn.classList.toggle('is-active', btn.getAttribute('data-size') === builderSize);
  });

  const qtyDisplay = document.getElementById('order-qty-display');
  if (qtyDisplay) qtyDisplay.textContent = String(builderQty);

  const addItemLabel = document.getElementById('checkout-add-item-label');
  if (addItemLabel) {
    addItemLabel.textContent = `Add to Cart · ${formatEgp(product.priceEgp * builderQty)}`;
  }

  const thresholdNote = document.getElementById('shipping-threshold-note');
  if (thresholdNote) {
    if (metrics.totalQuantity === 0) {
      thresholdNote.textContent = `Order ${metrics.freeShippingMinQty}+ hoodies for free shipping`;
    } else if (metrics.qualifiesFree) {
      thresholdNote.textContent = 'Complimentary shipping unlocked';
    } else {
      const remaining = metrics.freeShippingMinQty - metrics.totalQuantity;
      thresholdNote.textContent = `Add ${remaining} more hoodie${remaining === 1 ? '' : 's'} for free shipping`;
    }
  }

  // Sync Summary Cart Items
  const summaryItemsEl = document.getElementById('summary-cart-items');
  if (summaryItemsEl) {
    if (state.cart.length === 0) {
      summaryItemsEl.innerHTML = `
        <div class="summary-cart-empty">
          Your cart is empty. Add hoodies using the collection cards or the builder on the left.
        </div>
      `;
    } else {
      summaryItemsEl.innerHTML = state.cart
        .map(
          (item) => `
          <div class="summary-cart-row">
            <img
              src="${escapeHtml(item.imageUrl)}"
              alt="${escapeHtml(item.model)}"
              referrerpolicy="no-referrer"
              class="summary-cart-thumb"
            />
            <div class="summary-cart-meta">
              <p class="summary-cart-name">${escapeHtml(item.model)}</p>
              <p class="summary-cart-sub">${escapeHtml(item.color)} · Size <span class="font-mono">${escapeHtml(item.size)}</span> × ${item.quantity}</p>
            </div>
            <span class="summary-cart-price">${escapeHtml(formatEgp(item.unitPrice * item.quantity))}</span>
          </div>
        `
        )
        .join('');
    }
  }

  const summaryQtyLabel = document.getElementById('summary-qty-label');
  if (summaryQtyLabel) {
    summaryQtyLabel.textContent = `Cart Subtotal (${metrics.totalQuantity} ${metrics.totalQuantity === 1 ? 'pc' : 'pcs'})`;
  }

  const summarySubtotal = document.getElementById('summary-subtotal');
  if (summarySubtotal) summarySubtotal.textContent = formatEgp(metrics.subtotalAmount);

  const summaryShippingLabel = document.getElementById('summary-shipping-label');
  if (summaryShippingLabel) {
    summaryShippingLabel.textContent = `Flat Shipping (${governorate})`;
  }

  const summaryShippingAmount = document.getElementById('summary-shipping-amount');
  if (summaryShippingAmount) {
    summaryShippingAmount.textContent =
      metrics.totalQuantity === 0
        ? formatEgp(metrics.flatShippingFeeEgp)
        : metrics.shippingFee === 0
          ? 'FREE'
          : formatEgp(metrics.shippingFee);
  }

  const summaryPaymentEl = document.getElementById('summary-payment-method');
  if (summaryPaymentEl) summaryPaymentEl.textContent = paymentMethodObj.label;

  const summaryPaymentNoteEl = document.getElementById('summary-payment-note');
  if (summaryPaymentNoteEl) {
    summaryPaymentNoteEl.textContent = paymentMethodObj.instructions;
  }

  const summaryTotal = document.getElementById('summary-total-amount');
  if (summaryTotal) summaryTotal.textContent = formatEgp(metrics.totalAmount);

  const submitBtn = document.getElementById('order-submit-btn');
  const submitSpinner = document.getElementById('order-submit-spinner');
  const submitText = document.getElementById('order-submit-text');

  if (submitBtn) submitBtn.disabled = state.submitting;
  if (submitSpinner) submitSpinner.hidden = !state.submitting;
  if (submitText) {
    submitText.textContent = state.submitting
      ? 'Confirming Order...'
      : metrics.totalQuantity === 0
        ? 'Add Hoodie to Checkout'
        : `Confirm Order · ${formatEgp(metrics.totalAmount)}`;
  }
}

function renderValidationErrors() {
  const map = [
    ['fullName', 'order-full-name', 'err-full-name'],
    ['phone', 'order-phone', 'err-phone'],
    ['governorate', 'order-governorate', 'err-governorate'],
    ['address', 'order-address', 'err-address'],
    ['cart', null, 'err-cart'],
  ];

  map.forEach(([key, inputId, errId]) => {
    const input = inputId ? document.getElementById(inputId) : null;
    const errEl = document.getElementById(errId);
    const msg = state.errors[key];
    if (input) input.classList.toggle('is-invalid', Boolean(msg));
    if (errEl) {
      errEl.textContent = msg || '';
      errEl.hidden = !msg;
    }
  });

  const phoneHint = document.getElementById('hint-phone');
  if (phoneHint) phoneHint.hidden = Boolean(state.errors.phone);
}

function validateOrderForm() {
  const nextErrors = {};
  if (state.cart.length === 0) {
    nextErrors.cart = 'Please add at least one hoodie to your cart before confirming your order.';
  }
  if (state.orderForm.fullName.trim().length < 2) {
    nextErrors.fullName = 'Please enter your full name (at least 2 characters).';
  }
  const cleanPhone = normalizeEgyptianPhone(state.orderForm.phone);
  if (!EGYPT_PHONE_REGEX.test(cleanPhone)) {
    nextErrors.phone =
      'Enter a valid Egyptian mobile/WhatsApp number (e.g. 01012345678 or +201012345678).';
  }
  if (!state.orderForm.governorate.trim()) {
    nextErrors.governorate = 'Please select your delivery governorate.';
  }
  if (state.orderForm.address.trim().length < 8) {
    nextErrors.address =
      'Please include street name, building number, and nearest landmark.';
  }
  state.errors = nextErrors;
  renderValidationErrors();
  return Object.keys(nextErrors).length === 0;
}

function renderReceiptView() {
  const formEl = document.getElementById('order-booking-form');
  const receiptEl = document.getElementById('order-receipt-card');
  if (!formEl || !receiptEl) return;

  const r = state.confirmedReceipt;
  if (!r) {
    receiptEl.hidden = true;
    formEl.hidden = false;
    return;
  }

  formEl.hidden = true;
  receiptEl.hidden = false;

  const paymentMethodObj = getPaymentMethodInfo(r.paymentMethod);
  const whatsappUrl = buildWhatsAppOrderUrl(r);

  const itemsRowsHtml = (r.items || [])
    .map(
      (item) => `
      <div class="receipt-item-row">
        <span>
          <strong style="color: var(--ink);">${escapeHtml(item.model)}</strong>
          (${escapeHtml(item.color)}, Size <span class="font-mono">${escapeHtml(item.size)}</span>) × ${item.quantity}
        </span>
        <span class="font-mono tabular-nums" style="font-weight: 600; color: var(--ink);">
          ${escapeHtml(formatEgp(item.lineTotal ?? item.unitPrice * item.quantity))}
        </span>
      </div>
    `
    )
    .join('');

  receiptEl.innerHTML = `
    <div class="receipt-header">
      <div class="receipt-badge-icon">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="10"></circle>
          <path d="m9 12 2 2 4-4"></path>
        </svg>
      </div>
      <div>
        <p class="receipt-kicker">Booking Received · ${escapeHtml(r.status)}</p>
        <h3 class="receipt-title">Order #${escapeHtml(r.orderId)} Confirmed</h3>
        <p class="receipt-sub">
          We will message
          <span class="font-mono" style="font-weight: 500; color: var(--ink);">${escapeHtml(r.phone)}</span>
          on WhatsApp to confirm your sizing, delivery timing, and payment details.
        </p>
      </div>
    </div>

    <dl class="receipt-dl">
      <div>
        <dt>Recipient</dt>
        <dd>${escapeHtml(r.customerName)}</dd>
      </div>
      <div>
        <dt>Delivery Area</dt>
        <dd>${escapeHtml(r.governorate)}</dd>
      </div>
      <div class="receipt-dl-full">
        <dt>Address</dt>
        <dd>${escapeHtml(r.address)}</dd>
      </div>
      <div>
        <dt>Payment Method</dt>
        <dd>${escapeHtml(r.paymentMethod)}</dd>
      </div>
      <div>
        <dt>Total Pieces</dt>
        <dd class="font-mono tabular-nums">${r.totalQuantity} ${r.totalQuantity === 1 ? 'hoodie' : 'hoodies'}</dd>
      </div>
      ${
        r.notes
          ? `<div class="receipt-dl-full"><dt>Order Notes</dt><dd>${escapeHtml(r.notes)}</dd></div>`
          : ''
      }
    </dl>

    <div class="receipt-items-box">
      <p class="receipt-items-heading">Ordered Items</p>
      ${itemsRowsHtml}
    </div>

    <div class="receipt-payment-note">
      <strong>${escapeHtml(paymentMethodObj.label)}:</strong> ${escapeHtml(paymentMethodObj.instructions)}
    </div>

    <div class="receipt-totals">
      <div class="receipt-total-row">
        <span>Cart Subtotal (${r.totalQuantity} pcs)</span>
        <span class="font-mono tabular-nums" style="color: var(--ink);">${escapeHtml(formatEgp(r.subtotalAmount))}</span>
      </div>
      <div class="receipt-total-row">
        <span>Flat Shipping Fee</span>
        <span class="font-mono tabular-nums" style="color: var(--ink);">
          ${r.shippingFee === 0 ? '0 EGP (Free)' : escapeHtml(formatEgp(r.shippingFee))}
        </span>
      </div>
      <div class="receipt-total-grand">
        <span>Estimated Total (${escapeHtml(paymentMethodObj.shortLabel)})</span>
        <span class="font-mono tabular-nums">${escapeHtml(formatEgp(r.totalAmount))}</span>
      </div>
    </div>

    <div class="receipt-actions" style="flex-wrap: wrap;">
      <a href="${escapeHtml(whatsappUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-whatsapp" style="padding: 12px 20px; min-height: 44px; font-size: 14px; flex: 1 1 200px;">
        Send Order on WhatsApp
      </a>
      <button type="button" id="receipt-copy-wa-btn" class="btn btn-secondary-light" style="padding: 12px 18px; min-height: 44px; font-size: 14px;">
        Copy Details
      </button>
      <button type="button" id="receipt-print-btn" class="btn btn-secondary-light" style="padding: 12px 18px; min-height: 44px; font-size: 14px;">
        Print Receipt
      </button>
      <button type="button" id="receipt-new-order-btn" class="btn btn-gold" style="padding: 12px 20px; min-height: 44px; font-size: 14px; flex: 1 1 180px;">
        Start New Order
      </button>
    </div>
  `;

  document
    .getElementById('receipt-copy-wa-btn')
    ?.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(buildWhatsAppOrderMessage(r));
        showToast('Order summary copied for WhatsApp.');
      } catch {
        showToast('Use the Send Order on WhatsApp button above.');
      }
    });

  document
    .getElementById('receipt-new-order-btn')
    ?.addEventListener('click', () => {
      state.confirmedReceipt = null;
      state.errors = {};
      state.orderForm.fullName = '';
      state.orderForm.phone = '';
      state.orderForm.address = '';
      state.orderForm.notes = '';

      ['order-full-name', 'order-phone', 'order-address', 'order-notes'].forEach(
        (id) => {
          const el = document.getElementById(id);
          if (el) el.value = '';
        }
      );

      renderReceiptView();
      renderValidationErrors();
      renderCheckoutCart();
      renderOrderCalculator();
    });

  document
    .getElementById('receipt-print-btn')
    ?.addEventListener('click', () => window.print());
}

/* ---------------- Store Admin Drawer ---------------- */
function isAuthorizedAdmin() {
  return (
    Boolean(state.admin.user?.emailVerified) &&
    state.admin.user?.email === ADMIN_EMAIL
  );
}

async function loadAdminOrders() {
  if (!isAuthorizedAdmin()) return;
  state.admin.loadingOrders = true;
  state.admin.errorMessage = null;
  renderAdminDrawer();
  try {
    state.admin.orders = await fetchAllOrders();
  } catch (err) {
    state.admin.errorMessage =
      err instanceof Error ? err.message : 'Unable to load orders.';
  } finally {
    state.admin.loadingOrders = false;
    renderAdminDrawer();
  }
}

function openAdminDrawer() {
  state.admin.isOpen = true;
  const drawer = document.getElementById('admin-drawer');
  if (drawer) {
    drawer.hidden = false;
    document.body.style.overflow = 'hidden';
  }
  renderAdminDrawer();
  if (state.admin.authReady && isAuthorizedAdmin()) {
    void loadAdminOrders();
  }
}

function closeAdminDrawer() {
  state.admin.isOpen = false;
  const drawer = document.getElementById('admin-drawer');
  if (drawer) drawer.hidden = true;
  if (!state.quickView.isOpen && !state.cartDrawerOpen) {
    document.body.style.overflow = '';
  }
  if (window.location.hash === '#admin' && window.history?.replaceState) {
    window.history.replaceState(
      null,
      '',
      window.location.pathname + window.location.search
    );
  }
}

function renderAdminDrawer() {
  if (!state.admin.isOpen) return;
  const bodyEl = document.getElementById('admin-drawer-body');
  if (!bodyEl) return;

  if (!isFirebaseConfigured) {
    bodyEl.innerHTML = `
      <div class="alert-error" style="font-size: 13px;">
        <span>Firebase is not configured in this environment. Add your <code>VITE_FIREBASE_*</code> environment variables or <code>firebase-applet-config.json</code> to enable Order Bookings &amp; Store Admin.</span>
      </div>
    `;
    return;
  }

  const { authReady, user, orders, loadingOrders, statusFilter, errorMessage, savingShipping } =
    state.admin;

  if (!authReady) {
    bodyEl.innerHTML = `
      <div style="display: flex; align-items: center; justify-content: center; padding: 48px 0; font-size: 14px; color: var(--slate); gap: 8px;">
        <span class="spinner"></span>
        <span>Checking authentication...</span>
      </div>
    `;
    return;
  }

  if (!user) {
    bodyEl.innerHTML = `
      <div class="admin-box" style="text-align: center;">
        <h3 style="font-size: 16px; font-weight: 600; color: var(--ink); margin-bottom: 8px;">
          Store Administrator Sign-In
        </h3>
        <p style="font-size: 14px; color: var(--slate); margin-bottom: 20px;">
          Sign in with the store owner Google account to view customer bookings, update delivery status, and configure flat shipping fees.
        </p>
        ${errorMessage ? `<div class="alert-error" style="margin-bottom: 16px; text-align: left;"><span>${escapeHtml(errorMessage)}</span></div>` : ''}
        <button type="button" id="admin-signin-btn" class="btn btn-gold" style="padding: 10px 20px; min-height: 44px; font-size: 14px;">
          Sign in with Google
        </button>
      </div>
    `;
    document
      .getElementById('admin-signin-btn')
      ?.addEventListener('click', async () => {
        state.admin.errorMessage = null;
        try {
          await signInWithGoogle();
        } catch (err) {
          state.admin.errorMessage =
            err instanceof Error ? err.message : 'Google sign-in failed.';
          renderAdminDrawer();
        }
      });
    return;
  }

  if (!isAuthorizedAdmin()) {
    bodyEl.innerHTML = `
      <div class="alert-error" style="flex-direction: column; gap: 16px; font-size: 14px;">
        <p>Signed in as <strong>${escapeHtml(user.email || '')}</strong>, which does not have store admin permissions.</p>
        <button type="button" id="admin-signout-btn" class="btn btn-outline" style="padding: 8px 16px; font-size: 12px;">
          Sign Out
        </button>
      </div>
    `;
    document
      .getElementById('admin-signout-btn')
      ?.addEventListener('click', () => void logOut().catch(() => {}));
    return;
  }

  const filteredOrders =
    statusFilter === 'All'
      ? orders
      : orders.filter((o) => o.status === statusFilter);

  const statusOptionsHtml = ORDER_STATUSES.map(
    (st) =>
      `<option value="${escapeHtml(st)}" ${statusFilter === st ? 'selected' : ''}>${escapeHtml(st)}</option>`
  ).join('');

  const ordersContentHtml = loadingOrders
    ? `<div style="display: flex; align-items: center; justify-content: center; padding: 40px 0; font-size: 14px; color: var(--slate); gap: 8px;">
        <span class="spinner"></span>
        <span>Loading bookings...</span>
      </div>`
    : filteredOrders.length === 0
      ? `<div class="admin-box" style="text-align: center; font-size: 14px; color: var(--slate);">
          No hoodie bookings found for this filter yet.
        </div>`
      : `<div class="admin-orders-list">
          ${filteredOrders
            .map((order) => {
              const formattedDate = order.createdAtIso
                ? new Date(order.createdAtIso).toLocaleString('en-EG', {
                    month: 'short',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  })
                : '';
              const itemsListHtml = (order.items || [])
                .map(
                  (it) =>
                    `<div style="display: flex; justify-content: space-between; gap: 8px;">
                      <span><strong style="color: var(--ink);">${escapeHtml(it.model)}</strong> (${escapeHtml(it.color)}, Size ${escapeHtml(it.size)}) × ${it.quantity}</span>
                      <span class="font-mono tabular-nums" style="color: var(--ink); font-weight: 600;">${escapeHtml(formatEgp(it.lineTotal ?? it.unitPrice * it.quantity))}</span>
                    </div>`
                )
                .join('');
              const waCustomerUrl = buildWhatsAppOrderUrl(order, order.phone);

              return `
              <div class="admin-order-card">
                <div class="admin-order-top">
                  <div>
                    <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; margin-bottom: 4px;">
                      <p class="font-mono" style="font-size: 12px; font-weight: 600; color: var(--teal-dark);">
                        ${escapeHtml(order.orderId)}${formattedDate ? ` <span style="color: var(--slate); font-weight: 400;">· ${escapeHtml(formattedDate)}</span>` : ''}
                      </p>
                      <span class="admin-payment-badge">${escapeHtml(order.paymentMethod || 'Cash on Delivery (COD)')}</span>
                    </div>
                    <p style="font-size: 14px; font-weight: 600; color: var(--ink);">
                      ${escapeHtml(order.customerName)} · <span class="font-mono">${escapeHtml(order.phone)}</span>
                    </p>
                  </div>
                  <span class="font-mono tabular-nums" style="font-size: 14px; font-weight: 700; color: var(--navy);">
                    ${escapeHtml(formatEgp(order.totalAmount))}
                  </span>
                </div>

                <div style="font-size: 12px; color: var(--slate); display: flex; flex-direction: column; gap: 6px;">
                  <div class="admin-items-list">${itemsListHtml}</div>
                  <p>Subtotal: <span class="font-mono">${escapeHtml(formatEgp(order.subtotalAmount))}</span> · Shipping: <span class="font-mono">${order.shippingFee === 0 ? 'FREE' : escapeHtml(formatEgp(order.shippingFee))}</span> · Pieces: <span class="font-mono">${order.totalQuantity}</span></p>
                  <p>${escapeHtml(order.governorate)} — ${escapeHtml(order.address)}</p>
                  ${order.notes ? `<p>Notes: ${escapeHtml(order.notes)}</p>` : ''}
                </div>

                <div class="admin-order-actions">
                  <select data-order-status="${escapeHtml(order.id)}" aria-label="Status for ${escapeHtml(order.orderId)}" class="input-control" style="width: auto; height: 36px; font-size: 12px; padding: 0 10px;">
                    ${ORDER_STATUSES.map(
                      (st) =>
                        `<option value="${escapeHtml(st)}" ${order.status === st ? 'selected' : ''}>${escapeHtml(st)}</option>`
                    ).join('')}
                  </select>

                  <div class="admin-action-buttons">
                    <a href="${escapeHtml(waCustomerUrl)}" target="_blank" rel="noopener noreferrer" class="btn-whatsapp-sm">
                      WhatsApp Customer
                    </a>
                    <button type="button" data-delete-order="${escapeHtml(order.id)}" aria-label="Delete ${escapeHtml(order.orderId)}" class="btn-delete">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <path d="M3 6h18"></path>
                        <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"></path>
                        <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"></path>
                      </svg>
                      <span>Delete</span>
                    </button>
                  </div>
                </div>
              </div>
            `;
            })
            .join('')}
        </div>`;

  bodyEl.innerHTML = `
    <div style="display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; padding-bottom: 16px; border-bottom: 1px solid var(--border);">
      <div style="font-size: 12px; color: var(--slate);">
        Signed in as <strong style="color: var(--ink);">${escapeHtml(user.email || '')}</strong>
      </div>
      <div style="display: flex; align-items: center; gap: 8px;">
        <button type="button" id="admin-refresh-btn" class="btn btn-secondary-light" style="padding: 6px 12px; font-size: 12px;">
          Refresh
        </button>
        <button type="button" id="admin-signout-btn" class="btn btn-outline" style="padding: 6px 12px; font-size: 12px;">
          Sign Out
        </button>
      </div>
    </div>

    <div class="admin-box admin-box--muted">
      <h3 style="font-size: 12px; font-weight: 600; color: var(--ink); letter-spacing: 0.02em; margin-bottom: 12px;">
        Configurable Shipping Pricing
      </h3>
      <div class="admin-shipping-grid">
        <div>
          <label for="admin-flat-fee" style="display: block; font-size: 12px; color: var(--slate); margin-bottom: 4px;">
            Flat Shipping (EGP)
          </label>
          <input id="admin-flat-fee" type="number" min="0" max="500" value="${state.shippingConfig.flatShippingFeeEgp}" class="input-control font-mono" style="height: 40px;" />
        </div>
        <div>
          <label for="admin-min-qty" style="display: block; font-size: 12px; color: var(--slate); margin-bottom: 4px;">
            Free Shipping Min Qty
          </label>
          <input id="admin-min-qty" type="number" min="1" max="20" value="${state.shippingConfig.freeShippingMinQty}" class="input-control font-mono" style="height: 40px;" />
        </div>
        <button type="button" id="admin-save-shipping-btn" class="btn btn-navy" style="height: 40px; padding: 0 16px; font-size: 12px;" ${savingShipping ? 'disabled' : ''}>
          ${savingShipping ? 'Saving...' : 'Update Fee'}
        </button>
      </div>
    </div>

    ${errorMessage ? `<div class="alert-error">${escapeHtml(errorMessage)}</div>` : ''}

    <div>
      <div style="display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 16px;">
        <h3 style="font-size: 16px; font-weight: 600; color: var(--ink);">
          Booked Orders (${filteredOrders.length})
        </h3>
        <select id="admin-status-filter" aria-label="Filter orders by status" class="input-control" style="width: auto; height: 36px; font-size: 12px; padding: 0 12px;">
          <option value="All" ${statusFilter === 'All' ? 'selected' : ''}>All Statuses</option>
          ${statusOptionsHtml}
        </select>
      </div>
      ${ordersContentHtml}
    </div>
  `;

  document
    .getElementById('admin-refresh-btn')
    ?.addEventListener('click', () => void loadAdminOrders());
  document
    .getElementById('admin-signout-btn')
    ?.addEventListener('click', () => void logOut().catch(() => {}));

  document
    .getElementById('admin-status-filter')
    ?.addEventListener('change', (e) => {
      state.admin.statusFilter = e.target.value;
      renderAdminDrawer();
    });

  document
    .getElementById('admin-save-shipping-btn')
    ?.addEventListener('click', async () => {
      const fee = Number(document.getElementById('admin-flat-fee')?.value);
      const minQty = Number(document.getElementById('admin-min-qty')?.value);
      if (Number.isNaN(fee) || Number.isNaN(minQty)) return;

      state.admin.savingShipping = true;
      state.admin.errorMessage = null;
      renderAdminDrawer();
      try {
        const updated = await saveShippingConfig(fee, minQty);
        state.shippingConfig = updated;
        renderOrderCalculator();
        if (state.cartDrawerOpen) renderCartDrawer();
        showToast('Shipping settings updated');
      } catch (err) {
        state.admin.errorMessage =
          err instanceof Error ? err.message : 'Failed to save shipping fee.';
      } finally {
        state.admin.savingShipping = false;
        renderAdminDrawer();
      }
    });

  bodyEl.querySelectorAll('select[data-order-status]').forEach((sel) => {
    sel.addEventListener('change', async (e) => {
      const orderId = sel.getAttribute('data-order-status');
      const nextStatus = e.target.value;
      if (!orderId) return;
      try {
        await updateOrderStatus(orderId, nextStatus);
        state.admin.orders = state.admin.orders.map((o) =>
          o.id === orderId ? { ...o, status: nextStatus } : o
        );
        renderAdminDrawer();
      } catch (err) {
        state.admin.errorMessage =
          err instanceof Error ? err.message : 'Failed to update order status.';
        renderAdminDrawer();
      }
    });
  });

  bodyEl.querySelectorAll('button[data-delete-order]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const orderId = btn.getAttribute('data-delete-order');
      if (!orderId) return;
      try {
        await deleteOrderRecord(orderId);
        state.admin.orders = state.admin.orders.filter((o) => o.id !== orderId);
        renderAdminDrawer();
      } catch (err) {
        state.admin.errorMessage =
          err instanceof Error ? err.message : 'Failed to remove order.';
        renderAdminDrawer();
      }
    });
  });
}

/* ---------------- Bootstrap & Event Wiring ---------------- */
function init() {
  const yearEl = document.getElementById('footer-year');
  if (yearEl) yearEl.textContent = String(new Date().getFullYear());

  // Load persisted cart items
  state.cart = loadCartItems();
  state.addItemPanelOpen = state.cart.length === 0;

  // Hero Image Fallback
  const heroImg = document.getElementById('hero-campaign-img');
  const heroFallback = document.getElementById('hero-media-fallback');
  heroImg?.addEventListener('error', () => {
    heroImg.hidden = true;
    if (heroFallback) heroFallback.hidden = false;
  });

  // Mobile Menu Toggle
  const mobileToggle = document.getElementById('mobile-menu-toggle');
  const mobileNav = document.getElementById('mobile-nav');
  const iconOpen = document.getElementById('mobile-menu-icon-open');
  const iconClose = document.getElementById('mobile-menu-icon-close');

  const setMobileNavOpen = (open) => {
    if (!mobileNav || !mobileToggle || !iconOpen || !iconClose) return;
    mobileNav.hidden = !open;
    mobileToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    mobileToggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    iconOpen.hidden = open;
    iconClose.hidden = !open;
  };

  mobileToggle?.addEventListener('click', () => {
    setMobileNavOpen(Boolean(mobileNav?.hidden));
  });

  mobileNav?.querySelectorAll('a').forEach((link) => {
    link.addEventListener('click', () => setMobileNavOpen(false));
  });

  // Header & Hero CTAs
  document
    .getElementById('open-cart-btn')
    ?.addEventListener('click', openCartDrawer);
  document
    .getElementById('cart-close-btn')
    ?.addEventListener('click', closeCartDrawer);
  document.getElementById('cart-drawer')?.addEventListener('click', (e) => {
    if (e.target.id === 'cart-drawer') closeCartDrawer();
  });

  document
    .getElementById('nav-book-btn')
    ?.addEventListener('click', () => scrollToSection('order-booking'));
  document
    .getElementById('hero-explore-btn')
    ?.addEventListener('click', () => scrollToSection('collection'));
  document
    .getElementById('hero-book-btn')
    ?.addEventListener('click', () => scrollToSection('order-booking'));

  // Collection Filter Tabs
  document
    .getElementById('availability-filters')
    ?.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-filter]');
      if (!btn) return;
      state.filter = btn.getAttribute('data-filter') || 'All';
      document
        .querySelectorAll('#availability-filters .filter-tab')
        .forEach((tab) =>
          tab.classList.toggle(
            'is-active',
            tab.getAttribute('data-filter') === state.filter
          )
        );
      renderProductGrid();
    });

  // Product Grid Event Delegation
  document.getElementById('product-grid')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const action = btn.getAttribute('data-action');
    const modelId = btn.getAttribute('data-model-id');
    if (!modelId) return;

    if (action === 'card-swatch') {
      const color = btn.getAttribute('data-color');
      if (color) {
        state.activeCardColors[modelId] = color;
        renderProductGrid();
      }
    } else if (action === 'quick-view') {
      openQuickView(modelId);
    } else if (action === 'add-to-cart') {
      const product = HOODIE_MODELS.find((m) => m.id === modelId);
      if (!product) return;
      const chosenColor = state.activeCardColors[modelId] || product.primaryColor;
      const chosenSize = state.itemBuilder.size || 'L';
      if (addItemToCart(modelId, chosenColor, chosenSize, 1)) {
        showToast(`Added ${product.name} (${chosenColor}, ${chosenSize}) to cart`);
        openCartDrawer();
      }
    }
  });

  // Quick View Modal Listeners
  document
    .getElementById('modal-close-btn')
    ?.addEventListener('click', closeQuickView);
  document
    .getElementById('quick-view-modal')
    ?.addEventListener('click', (e) => {
      if (e.target.id === 'quick-view-modal') closeQuickView();
    });

  document
    .getElementById('modal-product-img')
    ?.addEventListener('error', () => {
      state.quickView.imageFailed = true;
      renderQuickViewModal();
    });

  document
    .getElementById('modal-color-list')
    ?.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-modal-color]');
      if (!btn) return;
      state.quickView.color = btn.getAttribute('data-modal-color');
      state.quickView.imageFailed = false;
      renderQuickViewModal();
    });

  document
    .getElementById('modal-size-list')
    ?.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-modal-size]');
      if (!btn) return;
      state.quickView.size = btn.getAttribute('data-modal-size');
      renderQuickViewModal();
    });

  document.getElementById('modal-qty-dec')?.addEventListener('click', () => {
    state.quickView.quantity = Math.max(1, state.quickView.quantity - 1);
    renderQuickViewModal();
  });

  document.getElementById('modal-qty-inc')?.addEventListener('click', () => {
    state.quickView.quantity = Math.min(10, state.quickView.quantity + 1);
    renderQuickViewModal();
  });

  document
    .getElementById('modal-size-tbody')
    ?.addEventListener('click', (e) => {
      const row = e.target.closest('tr[data-modal-size-row]');
      if (!row) return;
      state.quickView.size = row.getAttribute('data-modal-size-row');
      renderQuickViewModal();
    });

  document
    .getElementById('modal-select-order-btn')
    ?.addEventListener('click', () => {
      if (!state.quickView.product) return;
      const { product, color, size, quantity } = state.quickView;
      if (addItemToCart(product.id, color, size, quantity)) {
        closeQuickView();
        showToast(`Added ${quantity} × ${product.name} (${color}, ${size}) to cart`);
        openCartDrawer();
      }
    });

  // Fit Calculator Listeners
  document.getElementById('fit-height')?.addEventListener('input', (e) => {
    state.fit.heightCm = Number(e.target.value);
    renderSizeGuide();
  });

  document.getElementById('fit-weight')?.addEventListener('input', (e) => {
    state.fit.weightKg = Number(e.target.value);
    renderSizeGuide();
  });

  document.getElementById('fit-pref-group')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-pref]');
    if (!btn) return;
    state.fit.preference = btn.getAttribute('data-pref') || 'Standard';
    renderSizeGuide();
  });

  document.getElementById('fit-apply-btn')?.addEventListener('click', () => {
    state.itemBuilder.size = state.fit.recommendedSize;
    state.addItemPanelOpen = true;
    renderCheckoutCart();
    renderOrderCalculator();
    scrollToSection('order-booking');
    showToast(`Applied Size ${state.fit.recommendedSize} to the hoodie builder`);
  });

  // Checkout Multi-Item Builder & Payment Listeners
  populateOrderSelects();
  syncOrderColorOptions();

  document
    .getElementById('toggle-add-item-btn')
    ?.addEventListener('click', () => {
      state.addItemPanelOpen = !state.addItemPanelOpen;
      renderCheckoutCart();
    });

  document.getElementById('order-model')?.addEventListener('change', (e) => {
    const nextModel = e.target.value;
    const nextProduct = HOODIE_MODELS.find((m) => m.id === nextModel);
    if (!nextProduct) return;
    const keepsColor = nextProduct.colors.some(
      (c) => c.name === state.itemBuilder.color
    );
    state.itemBuilder.modelId = nextProduct.id;
    state.itemBuilder.color = keepsColor
      ? state.itemBuilder.color
      : nextProduct.primaryColor;
    syncOrderColorOptions();
    renderOrderCalculator();
  });

  document.getElementById('order-color')?.addEventListener('change', (e) => {
    state.itemBuilder.color = e.target.value;
    renderOrderCalculator();
  });

  document
    .getElementById('order-size-group')
    ?.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-size]');
      if (!btn) return;
      state.itemBuilder.size = btn.getAttribute('data-size') || 'L';
      renderOrderCalculator();
    });

  document.getElementById('qty-dec-btn')?.addEventListener('click', () => {
    state.itemBuilder.quantity = Math.max(1, state.itemBuilder.quantity - 1);
    renderOrderCalculator();
  });

  document.getElementById('qty-inc-btn')?.addEventListener('click', () => {
    state.itemBuilder.quantity = Math.min(10, state.itemBuilder.quantity + 1);
    renderOrderCalculator();
  });

  document
    .getElementById('checkout-add-item-btn')
    ?.addEventListener('click', () => {
      const { modelId, color, size, quantity } = state.itemBuilder;
      const product = getBuilderProduct();
      if (addItemToCart(modelId, color, size, quantity)) {
        state.itemBuilder.quantity = 1;
        state.addItemPanelOpen = false;
        renderCheckoutCart();
        renderOrderCalculator();
        showToast(`Added ${quantity} × ${product.name} (${color}, ${size}) to cart`);
      }
    });

  document
    .getElementById('order-payment-group')
    ?.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-payment-method]');
      if (!btn) return;
      const nextMethod = btn.getAttribute('data-payment-method');
      if (nextMethod) {
        state.orderForm.paymentMethod = nextMethod;
        renderPaymentMethods();
        renderOrderCalculator();
      }
    });

  document
    .getElementById('order-full-name')
    ?.addEventListener('input', (e) => {
      state.orderForm.fullName = e.target.value;
      if (state.errors.fullName) {
        delete state.errors.fullName;
        renderValidationErrors();
      }
    });

  document.getElementById('order-phone')?.addEventListener('input', (e) => {
    state.orderForm.phone = e.target.value;
    if (state.errors.phone) {
      delete state.errors.phone;
      renderValidationErrors();
    }
  });

  document
    .getElementById('order-governorate')
    ?.addEventListener('change', (e) => {
      state.orderForm.governorate = e.target.value;
      if (state.errors.governorate) {
        delete state.errors.governorate;
        renderValidationErrors();
      }
      renderOrderCalculator();
    });

  document.getElementById('order-address')?.addEventListener('input', (e) => {
    state.orderForm.address = e.target.value;
    if (state.errors.address) {
      delete state.errors.address;
      renderValidationErrors();
    }
  });

  document.getElementById('order-notes')?.addEventListener('input', (e) => {
    state.orderForm.notes = e.target.value;
  });

  // Restore any interrupted offline delivery draft
  const draft = loadPendingOrderDraft();
  if (draft) {
    if (draft.governorate && EGYPT_GOVERNORATES.includes(draft.governorate)) {
      state.orderForm.governorate = draft.governorate;
    }
    if (
      draft.paymentMethod &&
      PAYMENT_METHODS.some((m) => m.id === draft.paymentMethod)
    ) {
      state.orderForm.paymentMethod = draft.paymentMethod;
    }
    state.orderForm.fullName = String(draft.fullName || '');
    state.orderForm.phone = String(draft.phone || '');
    state.orderForm.address = String(draft.address || '');
    state.orderForm.notes = String(draft.notes || '');

    const setFieldValue = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.value = val;
    };
    setFieldValue('order-full-name', state.orderForm.fullName);
    setFieldValue('order-phone', state.orderForm.phone);
    setFieldValue('order-governorate', state.orderForm.governorate);
    setFieldValue('order-address', state.orderForm.address);
    setFieldValue('order-notes', state.orderForm.notes);
  }

  document.getElementById('order-retry-btn')?.addEventListener('click', () => {
    const formEl = document.getElementById('order-booking-form');
    if (formEl) {
      formEl.requestSubmit();
    }
  });

  document
    .getElementById('order-booking-form')
    ?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const submitErrEl = document.getElementById('order-submit-error');
      const submitErrTextEl = document.getElementById('order-submit-error-text');
      const retryBtnEl = document.getElementById('order-retry-btn');
      if (submitErrEl) submitErrEl.hidden = true;
      if (retryBtnEl) retryBtnEl.hidden = true;

      if (!validateOrderForm()) {
        if (state.errors.cart) {
          scrollToSection('order-booking');
        }
        return;
      }

      state.submitting = true;
      renderOrderCalculator();
      try {
        const receipt = await submitOrderBooking(
          state.orderForm,
          state.cart,
          state.shippingConfig
        );
        state.cart = [];
        state.addItemPanelOpen = true;
        state.confirmedReceipt = receipt;
        renderHeaderCartBadge();
        renderCheckoutCart();
        renderReceiptView();
        scrollToSection('order-booking');
      } catch (err) {
        const isOffline = Boolean(err && err.isOffline);
        const msg =
          err instanceof Error && !err.message.startsWith('{')
            ? err.message
            : 'Unable to save your order right now. Please verify your details and try again.';
        if (submitErrTextEl) submitErrTextEl.textContent = msg;
        if (retryBtnEl) retryBtnEl.hidden = !isOffline;
        if (submitErrEl) submitErrEl.hidden = false;
      } finally {
        state.submitting = false;
        renderOrderCalculator();
      }
    });

  window.addEventListener('online', () => {
    const submitErrEl = document.getElementById('order-submit-error');
    if (submitErrEl && !submitErrEl.hidden) {
      showToast('Back online — tap Retry Booking to confirm your order.');
    }
  });

  // Store Admin Drawer Listeners & Protected #admin Route
  document
    .getElementById('open-admin-btn')
    ?.addEventListener('click', openAdminDrawer);
  document
    .getElementById('admin-close-btn')
    ?.addEventListener('click', closeAdminDrawer);
  document.getElementById('admin-drawer')?.addEventListener('click', (e) => {
    if (e.target.id === 'admin-drawer') closeAdminDrawer();
  });

  window.addEventListener('hashchange', () => {
    if (window.location.hash === '#admin') {
      openAdminDrawer();
    }
  });

  // Global Escape Key Handler
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (state.quickView.isOpen) closeQuickView();
      if (state.cartDrawerOpen) closeCartDrawer();
      if (state.admin.isOpen) closeAdminDrawer();
    }
  });

  // Initial Renders
  renderProductGrid();
  renderSizeGuide();
  renderHeaderCartBadge();
  renderCheckoutCart();
  renderPaymentMethods();
  renderOrderCalculator();
  renderReceiptView();

  if (window.location.hash === '#admin') {
    openAdminDrawer();
  }

  // Sync Firebase Auth & Shipping Config
  subscribeToAuth((user) => {
    state.admin.user = user;
    state.admin.authReady = true;
    if (state.admin.isOpen) {
      if (isAuthorizedAdmin()) {
        void loadAdminOrders();
      } else {
        renderAdminDrawer();
      }
    }
  });

  fetchShippingConfig()
    .then((config) => {
      state.shippingConfig = config;
      renderOrderCalculator();
      if (state.cartDrawerOpen) renderCartDrawer();
      if (state.admin.isOpen) renderAdminDrawer();
    })
    .catch(() => {});
}

document.addEventListener('DOMContentLoaded', init);
