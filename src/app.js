import {
  DEFAULT_SHIPPING_CONFIG,
  EGYPT_GOVERNORATES,
  EGYPT_PHONE_REGEX,
  HOODIE_MODELS,
  ORDER_STATUSES,
  SIZE_GUIDE,
  formatEgp,
  normalizeEgyptianPhone,
} from './catalog.js';
import {
  ADMIN_EMAIL,
  deleteOrderRecord,
  fetchAllOrders,
  fetchShippingConfig,
  isFirebaseConfigured,
  loadPendingOrderDraft,
  logOut,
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
  orderForm: {
    fullName: '',
    phone: '',
    governorate: 'Cairo',
    address: '',
    modelId: HOODIE_MODELS[0].id,
    color: HOODIE_MODELS[0].primaryColor,
    size: 'L',
    quantity: 1,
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

function getSelectedProduct() {
  return (
    HOODIE_MODELS.find((m) => m.id === state.orderForm.modelId) ||
    HOODIE_MODELS[0]
  );
}

function getActiveColorOption(product, desiredColor) {
  return (
    product.colors.find((c) => c.name === desiredColor) || product.colors[0]
  );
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
                  data-action="select-order"
                  data-model-id="${escapeHtml(product.id)}"
                  class="btn btn-gold card-action-btn"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"></path>
                    <path d="M3 6h18"></path>
                    <path d="M16 10a4 4 0 0 1-8 0"></path>
                  </svg>
                  <span>Select &amp; Order</span>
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
    applyLabelEl.textContent = `Order Size ${state.fit.recommendedSize}`;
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
    size: state.orderForm.size || 'L',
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
  if (!state.admin.isOpen) {
    document.body.style.overflow = '';
  }
}

function renderQuickViewModal() {
  const { product, color, size, imageFailed } = state.quickView;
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
  setText(
    'modal-select-order-label',
    `Select & Order (${colorObj.name} · ${size})`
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

/* ---------------- Order Booking & Real-Time Price Calculator ---------------- */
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
  const product = getSelectedProduct();
  const colorSelect = document.getElementById('order-color');
  const activeColor = getActiveColorOption(product, state.orderForm.color);
  state.orderForm.color = activeColor.name;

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

function renderOrderCalculator() {
  const product = getSelectedProduct();
  const colorObj = getActiveColorOption(product, state.orderForm.color);
  const { quantity, size, governorate } = state.orderForm;
  const { flatShippingFeeEgp, freeShippingMinQty } = state.shippingConfig;

  const unitPrice = product.priceEgp;
  const subtotal = unitPrice * quantity;
  const qualifiesFree = quantity >= freeShippingMinQty;
  const shippingFee = qualifiesFree ? 0 : flatShippingFeeEgp;
  const totalPayable = subtotal + shippingFee;

  const modelSelect = document.getElementById('order-model');
  if (modelSelect) modelSelect.value = product.id;

  const colorSelect = document.getElementById('order-color');
  if (colorSelect) colorSelect.value = colorObj.name;

  const govSelect = document.getElementById('order-governorate');
  if (govSelect) govSelect.value = governorate;

  document.querySelectorAll('#order-size-group .size-choice-btn').forEach((btn) => {
    btn.classList.toggle('is-active', btn.getAttribute('data-size') === size);
  });

  const qtyDisplay = document.getElementById('order-qty-display');
  if (qtyDisplay) qtyDisplay.textContent = String(quantity);

  const thresholdNote = document.getElementById('shipping-threshold-note');
  if (thresholdNote) {
    thresholdNote.textContent = qualifiesFree
      ? 'Complimentary shipping unlocked'
      : `Order ${freeShippingMinQty}+ hoodies for free shipping`;
  }

  const thumb = document.getElementById('summary-thumb');
  if (thumb) {
    thumb.src = colorObj.imageUrl;
    thumb.alt = `${product.name} in ${colorObj.name}`;
  }

  const summaryModelName = document.getElementById('summary-model-name');
  if (summaryModelName) summaryModelName.textContent = product.name;

  const summaryVariant = document.getElementById('summary-variant');
  if (summaryVariant) {
    summaryVariant.innerHTML = `${escapeHtml(colorObj.name)} · Size <span class="font-mono" style="color: #fff; font-weight: 600;">${escapeHtml(size)}</span>`;
  }

  const summaryUnitEach = document.getElementById('summary-unit-each');
  if (summaryUnitEach) {
    summaryUnitEach.textContent = `${formatEgp(unitPrice)} each`;
  }

  const summaryQtyLabel = document.getElementById('summary-qty-label');
  if (summaryQtyLabel) {
    summaryQtyLabel.textContent = `Unit Price × ${quantity}`;
  }

  const summarySubtotal = document.getElementById('summary-subtotal');
  if (summarySubtotal) summarySubtotal.textContent = formatEgp(subtotal);

  const summaryShippingLabel = document.getElementById('summary-shipping-label');
  if (summaryShippingLabel) {
    summaryShippingLabel.textContent = `Flat Shipping (${governorate})`;
  }

  const summaryShippingAmount = document.getElementById('summary-shipping-amount');
  if (summaryShippingAmount) {
    summaryShippingAmount.textContent =
      shippingFee === 0 ? 'FREE' : formatEgp(shippingFee);
  }

  const summaryTotal = document.getElementById('summary-total-amount');
  if (summaryTotal) summaryTotal.textContent = formatEgp(totalPayable);

  const submitBtn = document.getElementById('order-submit-btn');
  const submitSpinner = document.getElementById('order-submit-spinner');
  const submitText = document.getElementById('order-submit-text');

  if (submitBtn) submitBtn.disabled = state.submitting;
  if (submitSpinner) submitSpinner.hidden = !state.submitting;
  if (submitText) {
    submitText.textContent = state.submitting
      ? 'Confirming Booking...'
      : `Confirm Order Booking · ${formatEgp(totalPayable)}`;
  }
}

function renderValidationErrors() {
  const map = [
    ['fullName', 'order-full-name', 'err-full-name'],
    ['phone', 'order-phone', 'err-phone'],
    ['governorate', 'order-governorate', 'err-governorate'],
    ['address', 'order-address', 'err-address'],
  ];

  map.forEach(([key, inputId, errId]) => {
    const input = document.getElementById(inputId);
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
          We will send a quick WhatsApp message to
          <span class="font-mono" style="font-weight: 500; color: var(--ink);">${escapeHtml(r.phone)}</span>
          to confirm sizing before dispatch.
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
        <dt>Hoodie Selection</dt>
        <dd>${escapeHtml(r.model)} (${escapeHtml(r.color)})</dd>
      </div>
      <div>
        <dt>Size &amp; Quantity</dt>
        <dd class="font-mono tabular-nums">Size ${escapeHtml(r.size)} × ${r.quantity}</dd>
      </div>
      ${
        r.notes
          ? `<div class="receipt-dl-full"><dt>Order Notes</dt><dd>${escapeHtml(r.notes)}</dd></div>`
          : ''
      }
    </dl>

    <div class="receipt-totals">
      <div class="receipt-total-row">
        <span>Subtotal (${r.quantity} × ${escapeHtml(formatEgp(r.unitPrice))})</span>
        <span class="font-mono tabular-nums" style="color: var(--ink);">${escapeHtml(formatEgp(r.unitPrice * r.quantity))}</span>
      </div>
      <div class="receipt-total-row">
        <span>Flat Shipping Fee</span>
        <span class="font-mono tabular-nums" style="color: var(--ink);">
          ${r.shippingFee === 0 ? '0 EGP (Free)' : escapeHtml(formatEgp(r.shippingFee))}
        </span>
      </div>
      <div class="receipt-total-grand">
        <span>Total Cash on Delivery</span>
        <span class="font-mono tabular-nums">${escapeHtml(formatEgp(r.totalAmount))}</span>
      </div>
    </div>

    <div class="receipt-actions">
      <button type="button" id="receipt-new-order-btn" class="btn btn-gold" style="padding: 12px 20px; min-height: 44px; font-size: 14px;">
        Book Another Hoodie
      </button>
      <button type="button" id="receipt-print-btn" class="btn btn-secondary-light" style="padding: 12px 20px; min-height: 44px; font-size: 14px;">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"></path>
          <path d="M6 9V3a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v6"></path>
          <rect x="6" y="14" width="12" height="8" rx="1"></rect>
        </svg>
        <span>Print Receipt</span>
      </button>
    </div>
  `;

  document
    .getElementById('receipt-new-order-btn')
    ?.addEventListener('click', () => {
      state.confirmedReceipt = null;
      state.errors = {};
      state.orderForm.fullName = '';
      state.orderForm.phone = '';
      state.orderForm.address = '';
      state.orderForm.notes = '';
      state.orderForm.quantity = 1;

      ['order-full-name', 'order-phone', 'order-address', 'order-notes'].forEach(
        (id) => {
          const el = document.getElementById(id);
          if (el) el.value = '';
        }
      );

      renderReceiptView();
      renderValidationErrors();
      renderOrderCalculator();
    });

  document
    .getElementById('receipt-print-btn')
    ?.addEventListener('click', () => window.print());
}

function prefillOrderAndScroll(modelId, color, size) {
  const product = HOODIE_MODELS.find((m) => m.id === modelId);
  if (!product) return;

  state.confirmedReceipt = null;
  state.orderForm.modelId = product.id;
  state.orderForm.color = color || state.activeCardColors[product.id] || product.primaryColor;
  if (size) {
    state.orderForm.size = size;
  }

  renderReceiptView();
  syncOrderColorOptions();
  renderOrderCalculator();
  closeQuickView();

  window.setTimeout(() => {
    scrollToSection('order-booking');
    showToast(
      `Selected ${product.name} (${state.orderForm.color}, Size ${state.orderForm.size})`
    );
  }, 50);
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
  if (!state.quickView.isOpen) {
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
              return `
              <div class="admin-order-card">
                <div class="admin-order-top">
                  <div>
                    <p class="font-mono" style="font-size: 12px; font-weight: 600; color: var(--teal-dark);">
                      ${escapeHtml(order.orderId)}${formattedDate ? ` <span style="color: var(--slate); font-weight: 400;">· ${escapeHtml(formattedDate)}</span>` : ''}
                    </p>
                    <p style="font-size: 14px; font-weight: 600; color: var(--ink);">
                      ${escapeHtml(order.customerName)} · <span class="font-mono">${escapeHtml(order.phone)}</span>
                    </p>
                  </div>
                  <span class="font-mono tabular-nums" style="font-size: 14px; font-weight: 700; color: var(--navy);">
                    ${escapeHtml(formatEgp(order.totalAmount))}
                  </span>
                </div>

                <div style="font-size: 12px; color: var(--slate); display: flex; flex-direction: column; gap: 4px;">
                  <p><strong style="color: var(--ink);">${escapeHtml(order.model)}</strong> (${escapeHtml(order.color)}, Size ${escapeHtml(order.size)}, Qty ${order.quantity})</p>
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
    ?.addEventListener('click', () => void logOut());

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

  // Navigation CTAs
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
    } else if (action === 'select-order') {
      prefillOrderAndScroll(modelId, state.activeCardColors[modelId]);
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
      prefillOrderAndScroll(
        state.quickView.product.id,
        state.quickView.color,
        state.quickView.size
      );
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
    state.confirmedReceipt = null;
    state.orderForm.size = state.fit.recommendedSize;
    renderReceiptView();
    renderOrderCalculator();
    scrollToSection('order-booking');
    showToast(`Applied recommended Size ${state.fit.recommendedSize} to your order`);
  });

  // Order Booking Form Listeners
  populateOrderSelects();
  syncOrderColorOptions();

  document.getElementById('order-model')?.addEventListener('change', (e) => {
    const nextModel = e.target.value;
    const nextProduct = HOODIE_MODELS.find((m) => m.id === nextModel);
    if (!nextProduct) return;
    const keepsColor = nextProduct.colors.some(
      (c) => c.name === state.orderForm.color
    );
    state.orderForm.modelId = nextProduct.id;
    state.orderForm.color = keepsColor
      ? state.orderForm.color
      : nextProduct.primaryColor;
    syncOrderColorOptions();
    renderOrderCalculator();
  });

  document.getElementById('order-color')?.addEventListener('change', (e) => {
    state.orderForm.color = e.target.value;
    renderOrderCalculator();
  });

  document
    .getElementById('order-size-group')
    ?.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-size]');
      if (!btn) return;
      state.orderForm.size = btn.getAttribute('data-size') || 'L';
      renderOrderCalculator();
    });

  document.getElementById('qty-dec-btn')?.addEventListener('click', () => {
    state.orderForm.quantity = Math.max(1, state.orderForm.quantity - 1);
    renderOrderCalculator();
  });

  document.getElementById('qty-inc-btn')?.addEventListener('click', () => {
    state.orderForm.quantity = Math.min(10, state.orderForm.quantity + 1);
    renderOrderCalculator();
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

  // Restore any interrupted offline booking draft
  const draft = loadPendingOrderDraft();
  if (draft) {
    if (draft.modelId && HOODIE_MODELS.some((m) => m.id === draft.modelId)) {
      state.orderForm.modelId = draft.modelId;
    }
    if (draft.color) state.orderForm.color = String(draft.color);
    if (draft.size && ['M', 'L', 'XL', 'XXL'].includes(draft.size)) {
      state.orderForm.size = draft.size;
    }
    if (draft.quantity) {
      state.orderForm.quantity = Math.max(1, Math.min(10, Number(draft.quantity) || 1));
    }
    if (draft.governorate && EGYPT_GOVERNORATES.includes(draft.governorate)) {
      state.orderForm.governorate = draft.governorate;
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
    setFieldValue('order-address', state.orderForm.address);
    setFieldValue('order-notes', state.orderForm.notes);
    syncOrderColorOptions();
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

      if (!validateOrderForm()) return;

      state.submitting = true;
      renderOrderCalculator();
      try {
        const receipt = await submitOrderBooking(
          state.orderForm,
          state.shippingConfig
        );
        state.confirmedReceipt = receipt;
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
      if (state.admin.isOpen) closeAdminDrawer();
    }
  });

  // Initial Renders
  renderProductGrid();
  renderSizeGuide();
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
      if (state.admin.isOpen) renderAdminDrawer();
    })
    .catch(() => {});
}

document.addEventListener('DOMContentLoaded', init);
