import {
  COLOR_IMAGES,
  DEFAULT_SHIPPING_CONFIG,
  EGYPT_GOVERNORATES,
  EGYPT_PHONE_REGEX,
  HOODY_SIZES,
  ORDER_STATUSES,
  PAYMENT_METHODS,
  PRODUCT_AVAILABILITY_STATUSES,
  SIZE_GUIDE,
  formatEgp,
  getDefaultProducts,
  getEffectiveAvailability,
  getProductTotalStock,
  normalizeEgyptianPhone,
  normalizeStockBySize,
  resolveColorSwatch,
  slugifyProductId,
} from './catalog.js';
import {
  ADMIN_EMAIL,
  PAYMENT_CONFIG,
  buildAdminWhatsAppCustomerUrl,
  buildWhatsAppOrderMessage,
  buildWhatsAppOrderUrl,
  deleteOrderRecord,
  deleteProductRecord,
  fetchActiveProducts,
  fetchAllOrders,
  fetchAllProductsAdmin,
  fetchShippingConfig,
  getPaymentMethodKey,
  isFirebaseConfigured,
  loadCartItems,
  loadPendingOrderDraft,
  logOut,
  saveCartItems,
  saveProductRecord,
  saveShippingConfig,
  seedDefaultProducts,
  signInWithGoogle,
  submitOrderBooking,
  subscribeToAuth,
  syncOrderStatusToSheets,
  toggleProductVisibility,
  updateOrderStatus,
  updateProductStock,
} from './firebase-client.js';

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const initialProducts = getDefaultProducts();

const state = {
  products: initialProducts,
  catalogFromFallback: true,
  filter: 'All',
  activeCardColors: Object.fromEntries(
    initialProducts.map((m) => [m.id, m.primaryColor])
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
    modelId: initialProducts[0].id,
    color: initialProducts[0].primaryColor,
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
    color: initialProducts[0].primaryColor,
    size: 'L',
    quantity: 1,
    imageFailed: false,
  },
  admin: {
    isOpen: false,
    authReady: false,
    user: null,
    activeTab: 'orders',
    orders: [],
    loadingOrders: false,
    statusFilter: 'All',
    products: [],
    loadingProducts: false,
    seedingProducts: false,
    savingProduct: false,
    savingStockId: null,
    confirmDeleteProductId: null,
    editingProduct: null,
    stockDrafts: {},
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

function getProductById(modelId) {
  return state.products.find((m) => m.id === modelId) || null;
}

function getBuilderProduct() {
  return getProductById(state.itemBuilder.modelId) || state.products[0] || null;
}

function getActiveColorOption(product, desiredColor) {
  return resolveColorSwatch(product, desiredColor);
}

function getPaymentMethodInfo(methodId) {
  return (
    PAYMENT_METHODS.find((m) => m.id === methodId) || PAYMENT_METHODS[0]
  );
}

function getSizeStock(product, size) {
  if (!product || getEffectiveAvailability(product) === 'Out of Stock') {
    return 0;
  }
  return Math.max(0, Number(product.stockBySize?.[size] ?? 0));
}

function getCartQtyForProductSize(modelId, size) {
  return state.cart
    .filter((item) => item.modelId === modelId && item.size === size)
    .reduce((sum, item) => sum + item.quantity, 0);
}

function getRemainingStockForSize(modelId, size) {
  const product = getProductById(modelId);
  if (!product) return 0;
  const total = getSizeStock(product, size);
  const inCart = getCartQtyForProductSize(modelId, size);
  return Math.max(0, total - inCart);
}

function hasAnyRemainingStock(product) {
  if (!product || getEffectiveAvailability(product) === 'Out of Stock') {
    return false;
  }
  return HOODY_SIZES.some((sz) => getRemainingStockForSize(product.id, sz) > 0);
}

function pickBestAvailableSize(product, preferredSize = 'L') {
  if (!product) return 'L';
  if (getRemainingStockForSize(product.id, preferredSize) > 0) {
    return preferredSize;
  }
  const firstRemaining = HOODY_SIZES.find(
    (sz) => getRemainingStockForSize(product.id, sz) > 0
  );
  if (firstRemaining) return firstRemaining;
  const firstInStock = HOODY_SIZES.find((sz) => getSizeStock(product, sz) > 0);
  return firstInStock || preferredSize || 'L';
}

/* ---------------- Live Storefront Catalog Sync ---------------- */
async function refreshStorefrontProducts() {
  const { products, fromFallback } = await fetchActiveProducts();
  state.products = products;
  state.catalogFromFallback = fromFallback;

  // Ensure active card colors stay valid
  const nextCardColors = {};
  products.forEach((p) => {
    const existingColor = state.activeCardColors[p.id];
    nextCardColors[p.id] = p.colors.includes(existingColor)
      ? existingColor
      : p.primaryColor;
  });
  state.activeCardColors = nextCardColors;

  // Sync builder selection with live products
  const builderProduct =
    getProductById(state.itemBuilder.modelId) || products[0] || null;
  if (builderProduct) {
    state.itemBuilder.modelId = builderProduct.id;
    state.itemBuilder.color = builderProduct.colors.includes(
      state.itemBuilder.color
    )
      ? state.itemBuilder.color
      : builderProduct.primaryColor;
    state.itemBuilder.size = pickBestAvailableSize(
      builderProduct,
      state.itemBuilder.size
    );
  }

  // Re-validate cart against live prices, visibility, and stock
  if (state.cart.length > 0) {
    saveCartItems(state.cart);
    state.cart = loadCartItems(state.products);
    saveCartItems(state.cart);
  }

  // Update Quick View if open
  if (state.quickView.isOpen && state.quickView.product) {
    const refreshedModalProduct = getProductById(state.quickView.product.id);
    if (refreshedModalProduct) {
      state.quickView.product = refreshedModalProduct;
      if (!refreshedModalProduct.colors.includes(state.quickView.color)) {
        state.quickView.color = refreshedModalProduct.primaryColor;
      }
      state.quickView.size = pickBestAvailableSize(
        refreshedModalProduct,
        state.quickView.size
      );
      renderQuickViewModal();
    } else {
      closeQuickView();
    }
  }

  populateOrderSelects();
  syncOrderColorOptions();
  renderProductGrid();
  renderHeaderCartBadge();
  renderCheckoutCart();
  renderOrderCalculator();
  if (state.cartDrawerOpen) {
    renderCartDrawer();
  }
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
  renderProductGrid();
  renderCheckoutCart();
  renderOrderCalculator();
  if (state.quickView.isOpen) {
    renderQuickViewModal();
  }
  if (state.cartDrawerOpen) {
    renderCartDrawer();
  }
}

function addItemToCart(modelId, color, size, quantity = 1) {
  const product = getProductById(modelId);
  if (!product || product.active === false) {
    showToast('This hoodie is currently unavailable.');
    return false;
  }

  if (getEffectiveAvailability(product) === 'Out of Stock') {
    showToast(`${product.name} is currently out of stock.`);
    return false;
  }

  const validSize = HOODY_SIZES.includes(size) ? size : 'L';
  const sizeStock = getSizeStock(product, validSize);
  if (sizeStock <= 0) {
    showToast(`Size ${validSize} is out of stock for ${product.name}.`);
    return false;
  }

  const remaining = getRemainingStockForSize(product.id, validSize);
  if (remaining <= 0) {
    showToast(
      `You already have all ${sizeStock} available pieces of ${product.name} (Size ${validSize}) in your cart.`
    );
    return false;
  }

  const swatch = getActiveColorOption(product, color);
  const requestedQty = Math.max(
    1,
    Math.min(10, Math.round(Number(quantity) || 1))
  );
  const qtyToAdd = Math.min(requestedQty, remaining);
  const key = `${product.id}__${swatch.name}__${validSize}`;

  const existing = state.cart.find((item) => item.key === key);
  if (existing) {
    const nextQty = Math.min(10, existing.quantity + qtyToAdd);
    if (nextQty === existing.quantity) {
      showToast('Maximum 10 pieces per item reached.');
      return false;
    }
    existing.quantity = nextQty;
  } else {
    if (state.cart.length >= 20) {
      showToast('Cart limit reached (up to 20 line items per order).');
      return false;
    }
    state.cart.push({
      key,
      modelId: product.id,
      model: product.name,
      color: swatch.name,
      size: validSize,
      quantity: qtyToAdd,
      unitPrice: product.price,
      imageUrl: swatch.imageUrl,
    });
  }

  if (qtyToAdd < requestedQty) {
    showToast(
      `Adjusted quantity to ${qtyToAdd} (only ${remaining} left in Size ${validSize}).`
    );
  }

  state.confirmedReceipt = null;
  renderReceiptView();
  persistAndRefreshCart();
  return true;
}

function updateCartItemQty(itemKey, delta) {
  const item = state.cart.find((entry) => entry.key === itemKey);
  if (!item) return;

  if (delta > 0) {
    const remaining = getRemainingStockForSize(item.modelId, item.size);
    if (remaining <= 0) {
      showToast(
        `No additional stock available for ${item.model} (Size ${item.size}).`
      );
      return;
    }
    if (item.quantity >= 10) {
      showToast('Maximum 10 pieces per line item.');
      return;
    }
    item.quantity = Math.min(10, item.quantity + delta);
  } else {
    const nextQty = item.quantity + delta;
    if (nextQty <= 0) {
      state.cart = state.cart.filter((entry) => entry.key !== itemKey);
    } else {
      item.quantity = nextQty;
    }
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
    .map((item) => {
      const remaining = getRemainingStockForSize(item.modelId, item.size);
      const canInc = remaining > 0 && item.quantity < 10;
      return `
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
            <button type="button" data-cart-inc="${escapeHtml(item.key)}" class="qty-btn" ${canInc ? '' : 'disabled'} aria-label="Increase quantity of ${escapeHtml(item.model)}">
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
    `;
    })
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

  const visibleProducts = state.products.filter((item) => item.active !== false);
  const filtered =
    state.filter === 'All'
      ? visibleProducts
      : visibleProducts.filter(
          (item) => getEffectiveAvailability(item) === state.filter
        );

  if (filtered.length === 0) {
    grid.innerHTML = `
      <div class="product-card-empty">
        No hoodie models match the selected availability filter right now.
      </div>
    `;
    return;
  }

  grid.innerHTML = filtered
    .map((product) => {
      const currentColorName =
        state.activeCardColors[product.id] || product.primaryColor;
      const swatch = getActiveColorOption(product, currentColorName);
      const imageKey = `${product.id}-${swatch.name}`;
      const imageFailed = Boolean(state.failedImages[imageKey]);

      const effectiveAvailability = getEffectiveAvailability(product);
      const isOutOfStock = effectiveAvailability === 'Out of Stock';
      const canAddAnySize = hasAnyRemainingStock(product);
      const availableSizes = HOODY_SIZES.filter(
        (sz) => getSizeStock(product, sz) > 0
      );
      const sizeSummaryText = isOutOfStock
        ? 'Sold Out'
        : `Sizes: ${availableSizes.join(', ')}`;

      const availabilityClass =
        effectiveAvailability === 'In Stock'
          ? 'availability-in-stock'
          : effectiveAvailability === 'Limited Batch'
            ? 'availability-limited'
            : 'availability-oos';

      const swatchesHtml = product.colors
        .map((colorName) => {
          const colorSwatch = resolveColorSwatch(product, colorName);
          const isSelected = colorSwatch.name === swatch.name;
          return `
            <button
              type="button"
              data-action="card-swatch"
              data-model-id="${escapeHtml(product.id)}"
              data-color="${escapeHtml(colorSwatch.name)}"
              aria-label="Select ${escapeHtml(colorSwatch.name)}"
              aria-pressed="${isSelected ? 'true' : 'false'}"
              title="${escapeHtml(colorSwatch.name)}"
              class="swatch-btn ${isSelected ? 'is-selected' : ''}"
              style="background-color: ${escapeHtml(colorSwatch.hex)};"
            ></button>
          `;
        })
        .join('');

      const mediaHtml = !imageFailed
        ? `<img
            src="${escapeHtml(swatch.imageUrl)}"
            alt="${escapeHtml(product.name)} in ${escapeHtml(swatch.name)}"
            referrerpolicy="no-referrer"
            data-image-key="${escapeHtml(imageKey)}"
            class="product-thumb-img"
          />`
        : `<div class="media-fallback media-fallback--light">
            <span style="font-size: 16px; font-weight: 600;">${escapeHtml(product.name)}</span>
            <span style="font-size: 12px; color: var(--slate); margin-top: 4px;">${escapeHtml(swatch.name)}</span>
          </div>`;

      const addButtonLabel = isOutOfStock
        ? 'Out of Stock'
        : !canAddAnySize
          ? 'Max in Cart'
          : 'Add to Cart';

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
                <span class="${availabilityClass}">${escapeHtml(effectiveAvailability)}</span>
                <span class="meta-dot" aria-hidden="true">·</span>
                <span class="meta-muted">${escapeHtml(sizeSummaryText)}</span>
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
              <span class="product-price">${escapeHtml(formatEgp(product.price))}</span>
            </div>

            <p class="product-fabric">${escapeHtml(product.fabricSpec)}</p>
            <p class="product-desc">${escapeHtml(product.description)}</p>

            <div class="product-footer">
              <div class="swatch-row">
                <div class="swatch-group" role="group" aria-label="Color options for ${escapeHtml(product.name)}">
                  ${swatchesHtml}
                </div>
                <span class="swatch-label">${escapeHtml(swatch.name)}</span>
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
                  ${isOutOfStock || !canAddAnySize ? 'disabled' : ''}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"></path>
                    <path d="M3 6h18"></path>
                    <path d="M16 10a4 4 0 0 1-8 0"></path>
                  </svg>
                  <span>${escapeHtml(addButtonLabel)}</span>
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
  state.fit.recommendedSize = HOODY_SIZES[score] || 'L';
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
  const product = getProductById(modelId);
  if (!product) return;

  const chosenColor =
    colorOverride || state.activeCardColors[product.id] || product.primaryColor;
  const bestSize = pickBestAvailableSize(product, state.itemBuilder.size || 'L');
  const remaining = getRemainingStockForSize(product.id, bestSize);

  state.quickView = {
    isOpen: true,
    product,
    color: chosenColor,
    size: bestSize,
    quantity: remaining > 0 ? 1 : 0,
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
  const { product, color, size, imageFailed } = state.quickView;
  if (!product) return;

  const swatch = getActiveColorOption(product, color);
  const effectiveAvailability = getEffectiveAvailability(product);
  const isModelOut = effectiveAvailability === 'Out of Stock';
  const sizeStock = getSizeStock(product, size);
  const remaining = getRemainingStockForSize(product.id, size);
  const maxAllowed = Math.min(10, remaining);
  const quantity =
    maxAllowed <= 0
      ? 0
      : Math.max(1, Math.min(maxAllowed, state.quickView.quantity || 1));
  state.quickView.quantity = quantity;

  const imgEl = document.getElementById('modal-product-img');
  const fallbackEl = document.getElementById('modal-image-fallback');
  const fallbackNameEl = document.getElementById('modal-fallback-name');
  const fallbackColorEl = document.getElementById('modal-fallback-color');

  if (imgEl && fallbackEl) {
    if (!imageFailed) {
      imgEl.src = swatch.imageUrl;
      imgEl.alt = `${product.name} — ${swatch.name}`;
      imgEl.hidden = false;
      fallbackEl.hidden = true;
    } else {
      imgEl.hidden = true;
      fallbackEl.hidden = false;
      if (fallbackNameEl) fallbackNameEl.textContent = product.name;
      if (fallbackColorEl) fallbackColorEl.textContent = swatch.name;
    }
  }

  const setText = (id, value) => {
    const el = document.getElementById(id);
    if (el) el.textContent = value;
  };

  setText('modal-fabric-spec', product.fabricSpec);
  setText('modal-short-desc', product.description);
  setText('modal-shipping-note', product.shippingNote);
  setText('quick-view-title', product.name);
  setText('modal-price', formatEgp(product.price));
  setText('modal-color-label', swatch.name);
  setText('modal-qty-display', String(quantity));

  const ctaBtn = document.getElementById('modal-select-order-btn');
  const decBtn = document.getElementById('modal-qty-dec');
  const incBtn = document.getElementById('modal-qty-inc');
  const canAdd = !isModelOut && sizeStock > 0 && remaining > 0;

  if (decBtn) decBtn.disabled = !canAdd || quantity <= 1;
  if (incBtn) incBtn.disabled = !canAdd || quantity >= maxAllowed;
  if (ctaBtn) ctaBtn.disabled = !canAdd;

  const ctaText = isModelOut
    ? 'Out of Stock'
    : sizeStock <= 0
      ? `Size ${size} Out of Stock`
      : remaining <= 0
        ? `Max Stock in Cart (Size ${size})`
        : `Add to Cart (${swatch.name} · ${size} × ${quantity})`;
  setText('modal-select-order-label', ctaText);

  const availEl = document.getElementById('modal-availability');
  if (availEl) {
    availEl.textContent = effectiveAvailability;
    availEl.className =
      effectiveAvailability === 'In Stock'
        ? 'availability-in-stock'
        : effectiveAvailability === 'Limited Batch'
          ? 'availability-limited'
          : 'availability-oos';
  }

  const colorListEl = document.getElementById('modal-color-list');
  if (colorListEl) {
    colorListEl.innerHTML = product.colors
      .map((colorName) => {
        const c = resolveColorSwatch(product, colorName);
        const active = c.name === swatch.name;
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
    sizeListEl.innerHTML = HOODY_SIZES.map((sz) => {
      const szStock = getSizeStock(product, sz);
      const szOut = szStock <= 0;
      const active = sz === size;
      return `
        <button
          type="button"
          data-modal-size="${escapeHtml(sz)}"
          class="size-choice-btn ${active ? 'is-active' : ''} ${szOut ? 'is-out-of-stock' : ''}"
          ${szOut ? 'disabled' : ''}
        >
          <span class="size-code-label">${escapeHtml(sz)}</span>
          <span class="size-stock-sub">${szOut ? 'Out' : `${szStock} left`}</span>
        </button>
      `;
    }).join('');
  }

  const tbodyEl = document.getElementById('modal-size-tbody');
  if (tbodyEl) {
    tbodyEl.innerHTML = SIZE_GUIDE.map((row) => {
      const active = row.size === size;
      const rowOut = getSizeStock(product, row.size) <= 0;
      return `
        <tr data-modal-size-row="${escapeHtml(row.size)}" class="${active ? 'is-active' : ''}" style="${rowOut ? 'opacity: 0.48; cursor: not-allowed;' : ''}">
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
    const visible = state.products.filter((m) => m.active !== false);
    modelSelect.innerHTML = visible
      .map((m) => {
        const eff = getEffectiveAvailability(m);
        const suffix = eff === 'Out of Stock' ? ' (Out of Stock)' : '';
        return `<option value="${escapeHtml(m.id)}">${escapeHtml(m.name)} — ${escapeHtml(formatEgp(m.price))}${suffix}</option>`;
      })
      .join('');
    if (visible.length > 0) {
      modelSelect.value = state.itemBuilder.modelId;
    }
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
  if (!product) return;
  const colorSelect = document.getElementById('order-color');
  const activeSwatch = getActiveColorOption(product, state.itemBuilder.color);
  state.itemBuilder.color = activeSwatch.name;

  if (colorSelect) {
    colorSelect.innerHTML = product.colors
      .map(
        (colorName) =>
          `<option value="${escapeHtml(colorName)}">${escapeHtml(colorName)}</option>`
      )
      .join('');
    colorSelect.value = activeSwatch.name;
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
    .map((item) => {
      const remaining = getRemainingStockForSize(item.modelId, item.size);
      const canInc = remaining > 0 && item.quantity < 10;
      return `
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
            <button type="button" data-checkout-inc="${escapeHtml(item.key)}" class="qty-btn" ${canInc ? '' : 'disabled'} aria-label="Increase quantity of ${escapeHtml(item.model)}">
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
    `;
    })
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
  const { governorate } = state.orderForm;
  const paymentMethodObj = getPaymentMethodInfo(state.orderForm.paymentMethod);
  const metrics = getCartMetrics();

  if (product) {
    const activeSwatch = getActiveColorOption(product, state.itemBuilder.color);
    const effectiveAvailability = getEffectiveAvailability(product);
    const isModelOut = effectiveAvailability === 'Out of Stock';

    if (getSizeStock(product, state.itemBuilder.size) <= 0) {
      state.itemBuilder.size = pickBestAvailableSize(
        product,
        state.itemBuilder.size
      );
    }

    const builderSize = state.itemBuilder.size;
    const sizeStock = getSizeStock(product, builderSize);
    const remaining = getRemainingStockForSize(product.id, builderSize);
    const maxAllowed = Math.min(10, remaining);
    const builderQty =
      maxAllowed <= 0
        ? 0
        : Math.max(1, Math.min(maxAllowed, state.itemBuilder.quantity || 1));
    state.itemBuilder.quantity = builderQty;

    const modelSelect = document.getElementById('order-model');
    if (modelSelect) modelSelect.value = product.id;

    const colorSelect = document.getElementById('order-color');
    if (colorSelect) colorSelect.value = activeSwatch.name;

    const sizeGroup = document.getElementById('order-size-group');
    if (sizeGroup) {
      sizeGroup.innerHTML = HOODY_SIZES.map((sz) => {
        const szStock = getSizeStock(product, sz);
        const szOut = szStock <= 0;
        const active = sz === builderSize;
        return `
          <button
            type="button"
            data-size="${escapeHtml(sz)}"
            class="size-choice-btn ${active ? 'is-active' : ''} ${szOut ? 'is-out-of-stock' : ''}"
            ${szOut ? 'disabled' : ''}
          >
            <span class="size-code-label">${escapeHtml(sz)}</span>
            <span class="size-stock-sub">${szOut ? 'Out' : `${szStock} left`}</span>
          </button>
        `;
      }).join('');
    }

    const qtyDisplay = document.getElementById('order-qty-display');
    if (qtyDisplay) qtyDisplay.textContent = String(builderQty);

    const canAdd = !isModelOut && sizeStock > 0 && remaining > 0;
    const decBtn = document.getElementById('qty-dec-btn');
    const incBtn = document.getElementById('qty-inc-btn');
    const addBtn = document.getElementById('checkout-add-item-btn');
    const addItemLabel = document.getElementById('checkout-add-item-label');

    if (decBtn) decBtn.disabled = !canAdd || builderQty <= 1;
    if (incBtn) incBtn.disabled = !canAdd || builderQty >= maxAllowed;
    if (addBtn) addBtn.disabled = !canAdd;
    if (addItemLabel) {
      addItemLabel.textContent = isModelOut
        ? 'Out of Stock'
        : sizeStock <= 0
          ? `Size ${builderSize} Out of Stock`
          : remaining <= 0
            ? `Max Stock in Cart`
            : `Add to Cart · ${formatEgp(product.price * builderQty)}`;
    }
  }

  const govSelect = document.getElementById('order-governorate');
  if (govSelect) govSelect.value = governorate;

  const thresholdNote = document.getElementById('shipping-threshold-note');
  if (thresholdNote) {
    if (metrics.totalQuantity === 0) {
      thresholdNote.textContent = `Order ${metrics.freeShippingMinQty}+ hoodies for free shipping`;
    } else if (metrics.qualifiesFree) {
      thresholdNote.textContent = 'Complimentary shipping unlocked';
    } else {
      const remainingFree = metrics.freeShippingMinQty - metrics.totalQuantity;
      thresholdNote.textContent = `Add ${remainingFree} more hoodie${remainingFree === 1 ? '' : 's'} for free shipping`;
    }
  }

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
    nextErrors.cart =
      'Please add at least one hoodie to your cart before confirming your order.';
  }
  if (state.orderForm.fullName.trim().length < 2) {
    nextErrors.fullName =
      'Please enter your full name (at least 2 characters).';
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
  const methodKey = getPaymentMethodKey(r.paymentMethod);
  const whatsappUrl = buildWhatsAppOrderUrl(r);

  const copyRows = [
    { label: 'Order ID', value: r.orderId, copyValue: r.orderId },
    {
      label: 'Total Amount',
      value: formatEgp(r.totalAmount),
      copyValue: String(r.totalAmount),
    },
  ];

  let cardBadge = 'Pay on Arrival';
  let cardDesc =
    'No advance transfer needed. Please keep the exact total ready in cash when the courier arrives after WhatsApp confirmation.';
  let extraPendingNote = '';

  if (methodKey === 'vodafone_cash') {
    cardBadge = 'Wallet Transfer';
    cardDesc =
      'Transfer the total amount to our mobile wallet below, then attach your transfer screenshot in WhatsApp.';
    if (PAYMENT_CONFIG.vodafoneCashNumber) {
      copyRows.push({
        label: 'Vodafone Cash / Wallet Number',
        value: PAYMENT_CONFIG.vodafoneCashNumber,
        copyValue: PAYMENT_CONFIG.vodafoneCashNumber,
      });
    } else {
      extraPendingNote =
        'Our verified wallet number will be shared immediately after you tap Confirm Order on WhatsApp.';
    }
  } else if (methodKey === 'bank_transfer') {
    cardBadge = 'InstaPay / Bank';
    cardDesc =
      'Send the total amount using the InstaPay handle or IBAN below, then attach your transfer screenshot in WhatsApp.';
    if (PAYMENT_CONFIG.bankAliasOrIban) {
      copyRows.push({
        label: 'InstaPay Handle / IBAN',
        value: PAYMENT_CONFIG.bankAliasOrIban,
        copyValue: PAYMENT_CONFIG.bankAliasOrIban,
      });
    }
    if (PAYMENT_CONFIG.bankBeneficiaryName) {
      copyRows.push({
        label: 'Beneficiary Name',
        value: PAYMENT_CONFIG.bankBeneficiaryName,
        copyValue: PAYMENT_CONFIG.bankBeneficiaryName,
      });
    }
    if (!PAYMENT_CONFIG.bankAliasOrIban && !PAYMENT_CONFIG.bankBeneficiaryName) {
      extraPendingNote =
        'Our InstaPay handle and bank transfer details will be shared immediately after you tap Confirm Order on WhatsApp.';
    }
  }

  const copyRowsHtml = copyRows
    .map(
      (row, idx) => `
      <div class="receipt-copy-row">
        <div class="receipt-copy-meta">
          <span class="receipt-copy-label">${escapeHtml(row.label)}</span>
          <span class="receipt-copy-value">${escapeHtml(row.value)}</span>
        </div>
        <button
          type="button"
          class="receipt-copy-btn"
          data-copy-value="${escapeHtml(row.copyValue)}"
          data-copy-label="${escapeHtml(row.label)}"
          aria-label="Copy ${escapeHtml(row.label)}"
          id="receipt-copy-field-${idx}"
        >
          <span>Copy</span>
        </button>
      </div>
    `
    )
    .join('');

  const paymentInstructionsHtml = `
    <div class="receipt-payment-card ${methodKey === 'cod' ? 'receipt-payment-card--cod' : ''}">
      <div class="receipt-payment-card-head">
        <span class="receipt-payment-card-title">${escapeHtml(paymentMethodObj.label)} Instructions</span>
        <span class="receipt-payment-badge">${escapeHtml(cardBadge)}</span>
      </div>
      <p class="receipt-payment-card-desc">${escapeHtml(cardDesc)}</p>
      <div class="receipt-payment-details">
        ${copyRowsHtml}
      </div>
      ${
        extraPendingNote
          ? `<p class="receipt-payment-card-desc" style="color: var(--slate);">${escapeHtml(extraPendingNote)}</p>`
          : ''
      }
      ${
        methodKey !== 'cod'
          ? `<p class="receipt-payment-hint">After transferring, tap "Confirm Order on WhatsApp" below and attach your transfer screenshot in the chat.</p>`
          : ''
      }
    </div>
  `;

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

    ${paymentInstructionsHtml}

    <div class="receipt-actions" style="flex-wrap: wrap;">
      <a href="${escapeHtml(whatsappUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-whatsapp" style="padding: 12px 20px; min-height: 44px; font-size: 14px; flex: 1 1 200px;">
        Confirm Order on WhatsApp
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

  receiptEl.querySelectorAll('.receipt-copy-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const valueToCopy = btn.getAttribute('data-copy-value') || '';
      const label = btn.getAttribute('data-copy-label') || 'Value';
      if (!valueToCopy) return;
      let copied = false;
      try {
        await navigator.clipboard.writeText(valueToCopy);
        copied = true;
      } catch {
        const tempInput = document.createElement('textarea');
        tempInput.value = valueToCopy;
        tempInput.setAttribute('readonly', '');
        tempInput.style.position = 'fixed';
        tempInput.style.opacity = '0';
        document.body.appendChild(tempInput);
        tempInput.select();
        try {
          copied = document.execCommand('copy');
        } catch {
          copied = false;
        }
        document.body.removeChild(tempInput);
      }
      if (copied) {
        const textSpan = btn.querySelector('span');
        if (textSpan) textSpan.textContent = 'Copied';
        btn.classList.add('is-copied');
        showToast(`${label} copied.`);
        window.setTimeout(() => {
          if (textSpan) textSpan.textContent = 'Copy';
          btn.classList.remove('is-copied');
        }, 2000);
      } else {
        showToast(`Copy manually: ${valueToCopy}`);
      }
    });
  });

  document
    .getElementById('receipt-copy-wa-btn')
    ?.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(buildWhatsAppOrderMessage(r));
        showToast('Order summary copied for WhatsApp.');
      } catch {
        showToast('Use the Confirm Order on WhatsApp button above.');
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

/* ---------------- Store Admin Drawer (Orders + Products & Inventory) ---------------- */
function isAuthorizedAdmin() {
  return (
    Boolean(state.admin.user?.emailVerified) &&
    state.admin.user?.email === ADMIN_EMAIL
  );
}

function createEmptyProductDraft() {
  return {
    isNew: true,
    id: '',
    name: '',
    description: '',
    fabricSpec: 'Warm Brushed Winter Fleece · Combed Cotton',
    price: 1350,
    shippingNote: 'Delivery across Egypt',
    imageUrl: COLOR_IMAGES['Classic Black'],
    colorsText: 'Classic Black, Olive Green, Heather Gray',
    availabilityStatus: 'In Stock',
    active: true,
    stockBySize: { M: 5, L: 8, XL: 6, XXL: 4 },
  };
}

function createEditProductDraft(product) {
  return {
    isNew: false,
    id: product.id,
    name: product.name,
    description: product.description,
    fabricSpec: product.fabricSpec,
    price: product.price,
    shippingNote: product.shippingNote,
    imageUrl: product.imageUrl,
    colorsText: (product.colors || []).join(', '),
    availabilityStatus: product.availabilityStatus,
    active: product.active !== false,
    stockBySize: { ...product.stockBySize },
  };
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

async function loadAdminProducts() {
  if (!isAuthorizedAdmin()) return;
  state.admin.loadingProducts = true;
  state.admin.errorMessage = null;
  renderAdminDrawer();
  try {
    const adminProducts = await fetchAllProductsAdmin();
    state.admin.products = adminProducts;
    const nextDrafts = {};
    adminProducts.forEach((p) => {
      nextDrafts[p.id] = { ...p.stockBySize };
    });
    state.admin.stockDrafts = nextDrafts;
  } catch (err) {
    state.admin.errorMessage =
      err instanceof Error ? err.message : 'Unable to load products.';
  } finally {
    state.admin.loadingProducts = false;
    renderAdminDrawer();
  }
}

async function loadAdminDashboardData() {
  if (!isAuthorizedAdmin()) return;
  await Promise.all([loadAdminOrders(), loadAdminProducts()]);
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
    void loadAdminDashboardData();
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

function renderAdminOrdersTab(ordersContentHtml, statusOptionsHtml, filteredCount) {
  const { statusFilter, savingShipping } = state.admin;
  return `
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

    <div>
      <div style="display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 16px;">
        <h3 style="font-size: 16px; font-weight: 600; color: var(--ink);">
          Booked Orders (${filteredCount})
        </h3>
        <select id="admin-status-filter" aria-label="Filter orders by status" class="input-control" style="width: auto; height: 36px; font-size: 12px; padding: 0 12px;">
          <option value="All" ${statusFilter === 'All' ? 'selected' : ''}>All Statuses</option>
          ${statusOptionsHtml}
        </select>
      </div>
      ${ordersContentHtml}
    </div>
  `;
}

function renderAdminProductEditorForm(draft) {
  const { savingProduct } = state.admin;
  const imagePresets = [
    ['Olive Green', COLOR_IMAGES['Olive Green']],
    ['Classic Black', COLOR_IMAGES['Classic Black']],
    ['Heather Gray', COLOR_IMAGES['Heather Gray']],
    ['Off-White', COLOR_IMAGES['Off-White']],
  ];
  const colorPresets = [
    'Olive Green',
    'Classic Black',
    'Heather Gray',
    'Off-White',
    'Deep Navy',
    'Charcoal',
    'Burgundy',
    'Sand',
  ];

  return `
    <form id="admin-product-form" class="admin-product-form" novalidate>
      <div class="admin-product-form-header">
        <h3 style="font-size: 15px; font-weight: 700; color: var(--navy);">
          ${draft.isNew ? 'Add New Hoodie to Catalog' : `Edit: ${escapeHtml(draft.name)}`}
        </h3>
        <button type="button" id="admin-cancel-product-btn" class="btn btn-outline btn-sm">
          Cancel
        </button>
      </div>

      <div class="form-grid" style="gap: 12px;">
        <div>
          <label for="admin-prod-name" class="field-label">Product Name *</label>
          <input id="admin-prod-name" type="text" maxlength="100" required value="${escapeHtml(draft.name)}" placeholder="e.g. Burgundy Heavyweight Hoodie" class="input-control" />
        </div>

        <div>
          <label for="admin-prod-id" class="field-label">Product ID / Slug</label>
          <input id="admin-prod-id" type="text" maxlength="64" value="${escapeHtml(draft.id)}" ${draft.isNew ? '' : 'disabled'} placeholder="Auto-generated from name" class="input-control font-mono" />
        </div>

        <div>
          <label for="admin-prod-price" class="field-label">Price (EGP) *</label>
          <input id="admin-prod-price" type="number" min="100" max="50000" required value="${Number(draft.price || 1350)}" class="input-control font-mono" />
        </div>

        <div>
          <label for="admin-prod-status" class="field-label">Availability Status</label>
          <select id="admin-prod-status" class="input-control">
            ${PRODUCT_AVAILABILITY_STATUSES.map(
              (st) =>
                `<option value="${escapeHtml(st)}" ${draft.availabilityStatus === st ? 'selected' : ''}>${escapeHtml(st)}</option>`
            ).join('')}
          </select>
        </div>

        <div>
          <label for="admin-prod-fabric" class="field-label">Fabric Spec</label>
          <input id="admin-prod-fabric" type="text" maxlength="120" value="${escapeHtml(draft.fabricSpec)}" class="input-control" />
        </div>

        <div>
          <label for="admin-prod-shipping" class="field-label">Shipping Note</label>
          <input id="admin-prod-shipping" type="text" maxlength="100" value="${escapeHtml(draft.shippingNote)}" class="input-control" />
        </div>

        <div class="field-full">
          <label for="admin-prod-image" class="field-label">Image URL</label>
          <input id="admin-prod-image" type="text" maxlength="500" value="${escapeHtml(draft.imageUrl)}" placeholder="/src/assets/images/... or https://..." class="input-control font-mono" />
          <div class="admin-preset-row">
            <span style="font-size: 11px; color: var(--slate);">Studio photos:</span>
            ${imagePresets
              .map(
                ([label, url]) =>
                  `<button type="button" data-img-preset="${escapeHtml(url)}" class="admin-preset-btn">${escapeHtml(label)}</button>`
              )
              .join('')}
          </div>
        </div>

        <div class="field-full">
          <label for="admin-prod-colors" class="field-label">Colors (comma-separated) *</label>
          <input id="admin-prod-colors" type="text" value="${escapeHtml(draft.colorsText)}" placeholder="Classic Black, Olive Green, Burgundy" class="input-control" />
          <div class="admin-preset-row">
            <span style="font-size: 11px; color: var(--slate);">Quick toggle:</span>
            ${colorPresets
              .map(
                (colorName) =>
                  `<button type="button" data-color-chip="${escapeHtml(colorName)}" class="admin-preset-btn">+ ${escapeHtml(colorName)}</button>`
              )
              .join('')}
          </div>
        </div>

        <div class="field-full">
          <label for="admin-prod-desc" class="field-label">Description</label>
          <textarea id="admin-prod-desc" rows="2" maxlength="600" class="input-control textarea-control">${escapeHtml(draft.description)}</textarea>
        </div>

        <div class="field-full">
          <span class="field-label">Stock by Size</span>
          <div class="admin-stock-grid">
            ${HOODY_SIZES.map(
              (sz) => `
              <div class="admin-stock-cell">
                <label for="admin-prod-stock-${sz}" class="admin-stock-label">Size ${sz}</label>
                <input id="admin-prod-stock-${sz}" type="number" min="0" max="9999" value="${Number(draft.stockBySize?.[sz] ?? 0)}" class="input-control font-mono" style="height: 36px;" />
              </div>
            `
            ).join('')}
          </div>
        </div>

        <div class="field-full">
          <label class="admin-checkbox-row">
            <input id="admin-prod-active" type="checkbox" ${draft.active ? 'checked' : ''} />
            <span>Show on storefront (Active)</span>
          </label>
        </div>
      </div>

      <div style="display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; padding-top: 6px;">
        <button type="button" id="admin-cancel-product-btn-2" class="btn btn-outline btn-sm">
          Cancel
        </button>
        <button type="submit" id="admin-save-product-btn" class="btn btn-gold btn-sm" ${savingProduct ? 'disabled' : ''}>
          ${savingProduct ? 'Saving...' : draft.isNew ? 'Create Hoodie' : 'Save Changes'}
        </button>
      </div>
    </form>
  `;
}

function renderAdminProductsTab() {
  const {
    products,
    loadingProducts,
    seedingProducts,
    editingProduct,
    savingStockId,
    confirmDeleteProductId,
    stockDrafts,
  } = state.admin;

  const toolbarHtml = `
    <div class="admin-products-toolbar">
      <div>
        <h3 style="font-size: 16px; font-weight: 600; color: var(--ink);">
          Catalog &amp; Size Inventory (${products.length})
        </h3>
      </div>
      <div class="admin-toolbar-actions">
        <button type="button" id="admin-seed-products-btn" class="btn btn-secondary-light btn-sm" ${seedingProducts ? 'disabled' : ''}>
          ${seedingProducts ? 'Seeding...' : 'Seed Default Products'}
        </button>
        <button type="button" id="admin-add-product-btn" class="btn btn-gold btn-sm">
          + Add New Hoodie
        </button>
      </div>
    </div>
  `;

  const unseededNoticeHtml =
    !loadingProducts && products.length === 0
      ? `<div class="admin-info-banner">
          <strong>Firestore catalog is empty.</strong> The storefront is currently showing built-in fallback hoodies. Click <strong>Seed Default Products</strong> to import the 4 default hoodies into Firestore so you can manage live stock and visibility.
        </div>`
      : '';

  const editorHtml = editingProduct
    ? renderAdminProductEditorForm(editingProduct)
    : '';

  const listHtml = loadingProducts
    ? `<div style="display: flex; align-items: center; justify-content: center; padding: 40px 0; font-size: 14px; color: var(--slate); gap: 8px;">
        <span class="spinner"></span>
        <span>Loading products...</span>
      </div>`
    : products.length === 0
      ? `<div class="admin-box" style="text-align: center; font-size: 13px; color: var(--slate);">
          No products saved in Firestore yet.
        </div>`
      : `<div class="admin-products-list">
          ${products
            .map((product) => {
              const draftStock =
                stockDrafts[product.id] || product.stockBySize;
              const isDirty = HOODY_SIZES.some(
                (sz) =>
                  Number(draftStock[sz] ?? 0) !==
                  Number(product.stockBySize?.[sz] ?? 0)
              );
              const totalUnits = getProductTotalStock({
                stockBySize: draftStock,
              });
              const effectiveStatus = getEffectiveAvailability({
                ...product,
                stockBySize: draftStock,
              });
              const statusChipClass =
                effectiveStatus === 'In Stock'
                  ? 'admin-status-chip--visible'
                  : effectiveStatus === 'Limited Batch'
                    ? 'admin-status-chip--limited'
                    : 'admin-status-chip--oos';
              const isConfirmDelete = confirmDeleteProductId === product.id;

              return `
              <div class="admin-product-card ${product.active ? '' : 'is-hidden-product'}">
                <div class="admin-product-top">
                  <div class="admin-product-identity">
                    <img
                      src="${escapeHtml(product.imageUrl)}"
                      alt="${escapeHtml(product.name)}"
                      referrerpolicy="no-referrer"
                      class="admin-product-thumb"
                    />
                    <div style="min-width: 0;">
                      <p style="font-size: 14px; font-weight: 700; color: var(--ink); line-height: 1.3;">
                        ${escapeHtml(product.name)}
                      </p>
                      <p class="font-mono" style="font-size: 11px; color: var(--slate); margin-top: 2px;">
                        ${escapeHtml(product.id)} · <strong style="color: var(--navy);">${escapeHtml(formatEgp(product.price))}</strong>
                      </p>
                      <div class="admin-badge-row">
                        <span class="admin-status-chip ${product.active ? 'admin-status-chip--visible' : 'admin-status-chip--hidden'}">
                          ${product.active ? 'Visible' : 'Hidden'}
                        </span>
                        <span class="admin-status-chip ${statusChipClass}">
                          ${escapeHtml(effectiveStatus)}
                        </span>
                        <span style="font-size: 11px; color: var(--slate);">
                          ${escapeHtml((product.colors || []).join(', '))}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                <div class="admin-stock-editor">
                  <div class="admin-stock-grid">
                    ${HOODY_SIZES.map((sz) => {
                      const val = Number(draftStock[sz] ?? 0);
                      return `
                        <div class="admin-stock-cell">
                          <span class="admin-stock-label">
                            <span>${sz}</span>
                            <span style="color: ${val === 0 ? 'var(--danger)' : 'var(--slate)'}; font-weight: 500;">${val === 0 ? 'Out' : 'pcs'}</span>
                          </span>
                          <div class="admin-stock-stepper">
                            <button type="button" data-stock-step="-1" data-prod-id="${escapeHtml(product.id)}" data-stock-size="${sz}" class="admin-stock-step-btn" aria-label="Decrease ${sz} stock for ${escapeHtml(product.name)}">-</button>
                            <input
                              type="number"
                              min="0"
                              max="9999"
                              value="${val}"
                              data-stock-input="${escapeHtml(product.id)}"
                              data-stock-size="${sz}"
                              aria-label="${sz} stock for ${escapeHtml(product.name)}"
                              class="admin-stock-input"
                            />
                            <button type="button" data-stock-step="1" data-prod-id="${escapeHtml(product.id)}" data-stock-size="${sz}" class="admin-stock-step-btn" aria-label="Increase ${sz} stock for ${escapeHtml(product.name)}">+</button>
                          </div>
                        </div>
                      `;
                    }).join('')}
                  </div>

                  <div class="admin-stock-footer">
                    <span style="font-size: 11px; color: var(--slate);">
                      Total stock: <strong class="font-mono" style="color: var(--ink);">${totalUnits} pcs</strong>
                      ${isDirty ? '<span style="color: var(--amber-text); font-weight: 600;"> · Unsaved changes</span>' : ''}
                    </span>
                    <button
                      type="button"
                      data-save-stock="${escapeHtml(product.id)}"
                      class="btn ${isDirty ? 'btn-gold' : 'btn-navy'} btn-sm"
                      style="min-height: 32px; padding: 6px 12px;"
                      ${savingStockId === product.id ? 'disabled' : ''}
                    >
                      ${savingStockId === product.id ? 'Saving...' : 'Save Stock'}
                    </button>
                  </div>
                </div>

                <div class="admin-product-actions">
                  <div style="display: flex; flex-wrap: wrap; gap: 8px;">
                    <button type="button" data-edit-product="${escapeHtml(product.id)}" class="btn btn-secondary-light btn-sm" style="min-height: 32px; padding: 6px 12px;">
                      Edit Details
                    </button>
                    <button type="button" data-toggle-visibility="${escapeHtml(product.id)}" class="btn btn-outline btn-sm" style="min-height: 32px; padding: 6px 12px;">
                      ${product.active ? 'Hide from Store' : 'Show on Store'}
                    </button>
                  </div>

                  ${
                    isConfirmDelete
                      ? `<div style="display: flex; align-items: center; gap: 6px;">
                          <button type="button" data-confirm-delete-product="${escapeHtml(product.id)}" class="btn btn-sm" style="min-height: 32px; padding: 6px 10px; background-color: var(--danger); color: var(--white);">
                            Confirm Delete
                          </button>
                          <button type="button" data-cancel-delete-product="${escapeHtml(product.id)}" class="btn btn-outline btn-sm" style="min-height: 32px; padding: 6px 10px;">
                            Cancel
                          </button>
                        </div>`
                      : `<button type="button" data-delete-product="${escapeHtml(product.id)}" class="btn-delete">
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                            <path d="M3 6h18"></path>
                            <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"></path>
                            <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"></path>
                          </svg>
                          <span>Delete</span>
                        </button>`
                  }
                </div>
              </div>
            `;
            })
            .join('')}
        </div>`;

  return `
    ${toolbarHtml}
    ${unseededNoticeHtml}
    ${editorHtml}
    ${listHtml}
  `;
}

function wireAdminProductsEvents(bodyEl) {
  document
    .getElementById('admin-add-product-btn')
    ?.addEventListener('click', () => {
      state.admin.editingProduct = createEmptyProductDraft();
      state.admin.errorMessage = null;
      renderAdminDrawer();
    });

  document
    .getElementById('admin-seed-products-btn')
    ?.addEventListener('click', async () => {
      state.admin.seedingProducts = true;
      state.admin.errorMessage = null;
      renderAdminDrawer();
      try {
        const { createdCount, skippedCount } = await seedDefaultProducts();
        await Promise.all([loadAdminProducts(), refreshStorefrontProducts()]);
        showToast(
          createdCount > 0
            ? `Seeded ${createdCount} default hoodies to Firestore${skippedCount > 0 ? ` (${skippedCount} already existed)` : ''}.`
            : 'All default hoodies already exist in Firestore.'
        );
      } catch (err) {
        state.admin.errorMessage =
          err instanceof Error ? err.message : 'Failed to seed default products.';
      } finally {
        state.admin.seedingProducts = false;
        renderAdminDrawer();
      }
    });

  const cancelEditor = () => {
    state.admin.editingProduct = null;
    state.admin.errorMessage = null;
    renderAdminDrawer();
  };
  document
    .getElementById('admin-cancel-product-btn')
    ?.addEventListener('click', cancelEditor);
  document
    .getElementById('admin-cancel-product-btn-2')
    ?.addEventListener('click', cancelEditor);

  const formEl = document.getElementById('admin-product-form');
  if (formEl && state.admin.editingProduct) {
    const syncDraftFromForm = () => {
      if (!state.admin.editingProduct) return;
      const d = state.admin.editingProduct;
      d.name = document.getElementById('admin-prod-name')?.value ?? d.name;
      if (d.isNew) {
        d.id = document.getElementById('admin-prod-id')?.value ?? d.id;
      }
      d.price = Number(
        document.getElementById('admin-prod-price')?.value ?? d.price
      );
      d.availabilityStatus =
        document.getElementById('admin-prod-status')?.value ??
        d.availabilityStatus;
      d.fabricSpec =
        document.getElementById('admin-prod-fabric')?.value ?? d.fabricSpec;
      d.shippingNote =
        document.getElementById('admin-prod-shipping')?.value ?? d.shippingNote;
      d.imageUrl =
        document.getElementById('admin-prod-image')?.value ?? d.imageUrl;
      d.colorsText =
        document.getElementById('admin-prod-colors')?.value ?? d.colorsText;
      d.description =
        document.getElementById('admin-prod-desc')?.value ?? d.description;
      d.active = Boolean(document.getElementById('admin-prod-active')?.checked);
      d.stockBySize = {
        M: Number(document.getElementById('admin-prod-stock-M')?.value ?? 0),
        L: Number(document.getElementById('admin-prod-stock-L')?.value ?? 0),
        XL: Number(document.getElementById('admin-prod-stock-XL')?.value ?? 0),
        XXL: Number(
          document.getElementById('admin-prod-stock-XXL')?.value ?? 0
        ),
      };
    };

    formEl.querySelectorAll('[data-img-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const presetUrl = btn.getAttribute('data-img-preset');
        const imgInput = document.getElementById('admin-prod-image');
        if (presetUrl && imgInput) {
          imgInput.value = presetUrl;
          syncDraftFromForm();
        }
      });
    });

    formEl.querySelectorAll('[data-color-chip]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const chipColor = btn.getAttribute('data-color-chip');
        const colorsInput = document.getElementById('admin-prod-colors');
        if (!chipColor || !colorsInput) return;
        const current = colorsInput.value
          .split(',')
          .map((c) => c.trim())
          .filter(Boolean);
        const exists = current.some(
          (c) => c.toLowerCase() === chipColor.toLowerCase()
        );
        const next = exists
          ? current.filter((c) => c.toLowerCase() !== chipColor.toLowerCase())
          : [...current, chipColor];
        colorsInput.value = next.join(', ');
        syncDraftFromForm();
      });
    });

    formEl.addEventListener('submit', async (e) => {
      e.preventDefault();
      syncDraftFromForm();
      const draft = state.admin.editingProduct;
      if (!draft) return;

      const parsedColors = String(draft.colorsText || '')
        .split(',')
        .map((c) => c.trim())
        .filter((c) => c.length >= 2 && c.length <= 40);

      if (draft.name.trim().length < 2) {
        state.admin.errorMessage =
          'Please enter a product name (at least 2 characters).';
        renderAdminDrawer();
        return;
      }
      if (parsedColors.length === 0) {
        state.admin.errorMessage =
          'Please enter at least one colorway (e.g. Classic Black).';
        renderAdminDrawer();
        return;
      }

      state.admin.savingProduct = true;
      state.admin.errorMessage = null;
      renderAdminDrawer();

      try {
        await saveProductRecord(
          {
            id: draft.isNew ? slugifyProductId(draft.id || draft.name) : draft.id,
            name: draft.name,
            description: draft.description,
            fabricSpec: draft.fabricSpec,
            price: draft.price,
            shippingNote: draft.shippingNote,
            imageUrl: draft.imageUrl,
            colors: parsedColors,
            availabilityStatus: draft.availabilityStatus,
            active: draft.active,
            stockBySize: normalizeStockBySize(draft.stockBySize),
          },
          draft.isNew
        );

        state.admin.editingProduct = null;
        await Promise.all([loadAdminProducts(), refreshStorefrontProducts()]);
        showToast(
          draft.isNew
            ? `Added "${draft.name.trim()}" to catalog.`
            : `Updated "${draft.name.trim()}".`
        );
      } catch (err) {
        state.admin.errorMessage =
          err instanceof Error ? err.message : 'Failed to save product.';
      } finally {
        state.admin.savingProduct = false;
        renderAdminDrawer();
      }
    });
  }

  bodyEl.querySelectorAll('[data-stock-step]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const prodId = btn.getAttribute('data-prod-id');
      const sz = btn.getAttribute('data-stock-size');
      const delta = Number(btn.getAttribute('data-stock-step') || 0);
      if (!prodId || !sz) return;
      const prod = state.admin.products.find((p) => p.id === prodId);
      const currentDraft = state.admin.stockDrafts[prodId] || {
        ...(prod?.stockBySize || { M: 0, L: 0, XL: 0, XXL: 0 }),
      };
      const nextVal = Math.max(
        0,
        Math.min(9999, Number(currentDraft[sz] ?? 0) + delta)
      );
      state.admin.stockDrafts[prodId] = { ...currentDraft, [sz]: nextVal };
      renderAdminDrawer();
    });
  });

  bodyEl.querySelectorAll('input[data-stock-input]').forEach((input) => {
    input.addEventListener('change', (e) => {
      const prodId = input.getAttribute('data-stock-input');
      const sz = input.getAttribute('data-stock-size');
      if (!prodId || !sz) return;
      const prod = state.admin.products.find((p) => p.id === prodId);
      const currentDraft = state.admin.stockDrafts[prodId] || {
        ...(prod?.stockBySize || { M: 0, L: 0, XL: 0, XXL: 0 }),
      };
      const nextVal = Math.max(
        0,
        Math.min(9999, Math.round(Number(e.target.value) || 0))
      );
      state.admin.stockDrafts[prodId] = { ...currentDraft, [sz]: nextVal };
      renderAdminDrawer();
    });
  });

  bodyEl.querySelectorAll('[data-save-stock]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const prodId = btn.getAttribute('data-save-stock');
      if (!prodId) return;
      const prod = state.admin.products.find((p) => p.id === prodId);
      if (!prod) return;
      const draftStock = state.admin.stockDrafts[prodId] || prod.stockBySize;

      state.admin.savingStockId = prodId;
      state.admin.errorMessage = null;
      renderAdminDrawer();
      try {
        const result = await updateProductStock(
          prodId,
          draftStock,
          prod.availabilityStatus
        );
        state.admin.products = state.admin.products.map((p) =>
          p.id === prodId
            ? {
                ...p,
                stockBySize: result.stockBySize,
                availabilityStatus: result.availabilityStatus,
              }
            : p
        );
        state.admin.stockDrafts[prodId] = { ...result.stockBySize };
        await refreshStorefrontProducts();
        showToast(`Saved stock for ${prod.name}`);
      } catch (err) {
        state.admin.errorMessage =
          err instanceof Error ? err.message : 'Failed to update stock.';
      } finally {
        state.admin.savingStockId = null;
        renderAdminDrawer();
      }
    });
  });

  bodyEl.querySelectorAll('[data-edit-product]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const prodId = btn.getAttribute('data-edit-product');
      const prod = state.admin.products.find((p) => p.id === prodId);
      if (!prod) return;
      state.admin.editingProduct = createEditProductDraft(prod);
      state.admin.errorMessage = null;
      renderAdminDrawer();
    });
  });

  bodyEl.querySelectorAll('[data-toggle-visibility]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const prodId = btn.getAttribute('data-toggle-visibility');
      const prod = state.admin.products.find((p) => p.id === prodId);
      if (!prod) return;
      const nextActive = !prod.active;
      state.admin.errorMessage = null;
      try {
        await toggleProductVisibility(prodId, nextActive);
        state.admin.products = state.admin.products.map((p) =>
          p.id === prodId ? { ...p, active: nextActive } : p
        );
        await refreshStorefrontProducts();
        showToast(
          nextActive
            ? `${prod.name} is now visible on the storefront.`
            : `${prod.name} hidden from the storefront.`
        );
        renderAdminDrawer();
      } catch (err) {
        state.admin.errorMessage =
          err instanceof Error ? err.message : 'Failed to update visibility.';
        renderAdminDrawer();
      }
    });
  });

  bodyEl.querySelectorAll('[data-delete-product]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.admin.confirmDeleteProductId =
        btn.getAttribute('data-delete-product');
      renderAdminDrawer();
    });
  });

  bodyEl.querySelectorAll('[data-cancel-delete-product]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.admin.confirmDeleteProductId = null;
      renderAdminDrawer();
    });
  });

  bodyEl.querySelectorAll('[data-confirm-delete-product]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const prodId = btn.getAttribute('data-confirm-delete-product');
      if (!prodId) return;
      state.admin.errorMessage = null;
      try {
        await deleteProductRecord(prodId);
        state.admin.confirmDeleteProductId = null;
        state.admin.products = state.admin.products.filter(
          (p) => p.id !== prodId
        );
        delete state.admin.stockDrafts[prodId];
        await refreshStorefrontProducts();
        showToast('Product deleted from Firestore.');
        renderAdminDrawer();
      } catch (err) {
        state.admin.errorMessage =
          err instanceof Error ? err.message : 'Failed to delete product.';
        renderAdminDrawer();
      }
    });
  });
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

  const {
    authReady,
    user,
    activeTab,
    orders,
    loadingOrders,
    statusFilter,
    products,
    errorMessage,
  } = state.admin;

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
          Sign in with the store owner Google account to manage hoodie inventory, view customer bookings, update delivery status, and configure flat shipping fees.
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
              const waCustomerUrl = buildAdminWhatsAppCustomerUrl(order);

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

  const tabBodyHtml =
    activeTab === 'products'
      ? renderAdminProductsTab()
      : renderAdminOrdersTab(
          ordersContentHtml,
          statusOptionsHtml,
          filteredOrders.length
        );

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

    <div class="admin-tabs" role="tablist" aria-label="Admin sections">
      <button type="button" role="tab" aria-selected="${activeTab === 'orders' ? 'true' : 'false'}" data-admin-tab="orders" class="admin-tab-btn ${activeTab === 'orders' ? 'is-active' : ''}">
        <span>Orders &amp; Shipping</span>
        <span class="admin-tab-count">${orders.length}</span>
      </button>
      <button type="button" role="tab" aria-selected="${activeTab === 'products' ? 'true' : 'false'}" data-admin-tab="products" class="admin-tab-btn ${activeTab === 'products' ? 'is-active' : ''}">
        <span>Products &amp; Inventory</span>
        <span class="admin-tab-count">${products.length}</span>
      </button>
    </div>

    ${errorMessage ? `<div class="alert-error"><span>${escapeHtml(errorMessage)}</span></div>` : ''}

    ${tabBodyHtml}
  `;

  bodyEl.querySelectorAll('[data-admin-tab]').forEach((tabBtn) => {
    tabBtn.addEventListener('click', () => {
      const nextTab = tabBtn.getAttribute('data-admin-tab');
      if (nextTab === 'orders' || nextTab === 'products') {
        state.admin.activeTab = nextTab;
        state.admin.errorMessage = null;
        renderAdminDrawer();
      }
    });
  });

  document
    .getElementById('admin-refresh-btn')
    ?.addEventListener('click', () => void loadAdminDashboardData());
  document
    .getElementById('admin-signout-btn')
    ?.addEventListener('click', () => void logOut().catch(() => {}));

  if (activeTab === 'products') {
    wireAdminProductsEvents(bodyEl);
    return;
  }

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
      const orderDocId = sel.getAttribute('data-order-status');
      const nextStatus = e.target.value;
      if (!orderDocId) return;
      const targetOrder = state.admin.orders.find((o) => o.id === orderDocId);
      try {
        await updateOrderStatus(orderDocId, nextStatus);
        state.admin.orders = state.admin.orders.map((o) =>
          o.id === orderDocId ? { ...o, status: nextStatus } : o
        );
        renderAdminDrawer();
        void syncOrderStatusToSheets({
          orderId: targetOrder?.orderId || orderDocId,
          sheetOrderId: targetOrder?.sheetOrderId || '',
          status: nextStatus,
        });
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

  // Load persisted cart items against initial defaults (re-synced when Firestore catalog loads)
  state.cart = loadCartItems(state.products);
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
      const product = getProductById(modelId);
      if (!product) return;
      const chosenColor = state.activeCardColors[modelId] || product.primaryColor;
      const preferredSize = state.itemBuilder.size || 'L';
      const chosenSize = pickBestAvailableSize(product, preferredSize);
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
      if (!btn || btn.disabled) return;
      const nextSize = btn.getAttribute('data-modal-size');
      if (nextSize && state.quickView.product) {
        if (getSizeStock(state.quickView.product, nextSize) <= 0) return;
        state.quickView.size = nextSize;
        const remaining = getRemainingStockForSize(
          state.quickView.product.id,
          nextSize
        );
        state.quickView.quantity = remaining > 0 ? 1 : 0;
        renderQuickViewModal();
      }
    });

  document.getElementById('modal-qty-dec')?.addEventListener('click', () => {
    state.quickView.quantity = Math.max(1, state.quickView.quantity - 1);
    renderQuickViewModal();
  });

  document.getElementById('modal-qty-inc')?.addEventListener('click', () => {
    if (!state.quickView.product) return;
    const remaining = getRemainingStockForSize(
      state.quickView.product.id,
      state.quickView.size
    );
    const maxAllowed = Math.min(10, remaining);
    if (maxAllowed <= 0) return;
    state.quickView.quantity = Math.min(maxAllowed, state.quickView.quantity + 1);
    renderQuickViewModal();
  });

  document
    .getElementById('modal-size-tbody')
    ?.addEventListener('click', (e) => {
      const row = e.target.closest('tr[data-modal-size-row]');
      if (!row || !state.quickView.product) return;
      const nextSize = row.getAttribute('data-modal-size-row');
      if (!nextSize || getSizeStock(state.quickView.product, nextSize) <= 0) {
        return;
      }
      state.quickView.size = nextSize;
      const remaining = getRemainingStockForSize(
        state.quickView.product.id,
        nextSize
      );
      state.quickView.quantity = remaining > 0 ? 1 : 0;
      renderQuickViewModal();
    });

  document
    .getElementById('modal-select-order-btn')
    ?.addEventListener('click', () => {
      if (!state.quickView.product) return;
      const { product, color, size, quantity } = state.quickView;
      if (addItemToCart(product.id, color, size, quantity)) {
        closeQuickView();
        showToast(
          `Added ${quantity} × ${product.name} (${color}, ${size}) to cart`
        );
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
    const nextProduct = getProductById(nextModel);
    if (!nextProduct) return;
    const keepsColor = nextProduct.colors.includes(state.itemBuilder.color);
    state.itemBuilder.modelId = nextProduct.id;
    state.itemBuilder.color = keepsColor
      ? state.itemBuilder.color
      : nextProduct.primaryColor;
    state.itemBuilder.size = pickBestAvailableSize(
      nextProduct,
      state.itemBuilder.size
    );
    state.itemBuilder.quantity = 1;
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
      if (!btn || btn.disabled) return;
      const nextSize = btn.getAttribute('data-size') || 'L';
      const product = getBuilderProduct();
      if (product && getSizeStock(product, nextSize) <= 0) return;
      state.itemBuilder.size = nextSize;
      state.itemBuilder.quantity = 1;
      renderOrderCalculator();
    });

  document.getElementById('qty-dec-btn')?.addEventListener('click', () => {
    state.itemBuilder.quantity = Math.max(1, state.itemBuilder.quantity - 1);
    renderOrderCalculator();
  });

  document.getElementById('qty-inc-btn')?.addEventListener('click', () => {
    const product = getBuilderProduct();
    if (!product) return;
    const remaining = getRemainingStockForSize(
      product.id,
      state.itemBuilder.size
    );
    const maxAllowed = Math.min(10, remaining);
    if (maxAllowed <= 0) return;
    state.itemBuilder.quantity = Math.min(
      maxAllowed,
      state.itemBuilder.quantity + 1
    );
    renderOrderCalculator();
  });

  document
    .getElementById('checkout-add-item-btn')
    ?.addEventListener('click', () => {
      const { modelId, color, size, quantity } = state.itemBuilder;
      const product = getBuilderProduct();
      if (product && addItemToCart(modelId, color, size, quantity)) {
        state.itemBuilder.quantity = 1;
        state.addItemPanelOpen = false;
        renderCheckoutCart();
        renderOrderCalculator();
        showToast(
          `Added ${quantity} × ${product.name} (${color}, ${size}) to cart`
        );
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
          state.shippingConfig,
          state.products
        );
        state.cart = [];
        state.addItemPanelOpen = true;
        state.confirmedReceipt = receipt;
        renderHeaderCartBadge();
        renderProductGrid();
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

  // Fetch live active products & shipping config from Firestore
  void refreshStorefrontProducts();

  subscribeToAuth((user) => {
    state.admin.user = user;
    state.admin.authReady = true;
    if (state.admin.isOpen) {
      if (isAuthorizedAdmin()) {
        void loadAdminDashboardData();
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
