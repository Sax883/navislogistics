const loginScreen = document.querySelector('#login-screen');
const adminShell = document.querySelector('#admin-shell');
const loginForm = document.querySelector('#login-form');
const loginError = document.querySelector('#login-error');
const toast = document.querySelector('#toast');
let activeView = 'overview';
let toastTimer;
let shipmentsCache = [];
let supportThreadsCache = [];
let activeSupportTrackingNumber = null;
let supportPollTimer;
let pendingProofPhotos = [];
let activeProofShipment = null;

const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const dateShort = value => value ? new Date(value).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '—';
const dateTime = value => value ? new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—';
const statusClass = status => String(status || '').toLowerCase().replace(/\s+/g, '-');
const renderIcons = () => window.lucide?.createIcons();

renderIcons();
document.querySelector('#today-date').textContent = new Date().toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });

async function request(url, options = {}) {
  const response = await fetch(url, {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options
  });
  const data = response.status === 204 ? {} : await response.json();
  if (!response.ok) {
    const error = new Error(data.message || 'The request could not be completed.');
    error.status = response.status;
    throw error;
  }
  return data;
}

async function initialize() {
  try {
    const data = await request('/api/auth/me');
    showConsole(data.email);
  } catch (error) {
    loginScreen.classList.remove('hidden');
    adminShell.classList.add('hidden');
    if (error.status !== 401) {
      loginError.textContent = `Unable to connect to the operations service: ${error.message}`;
    }
  }
}

function showConsole(email) {
  loginScreen.classList.add('hidden');
  adminShell.classList.remove('hidden');
  document.querySelector('#admin-avatar').textContent = (email || 'N').charAt(0).toUpperCase();
  refreshData();
}

async function refreshData() {
  try {
    const [summary, list, support] = await Promise.all([
      request('/api/admin/summary'),
      request('/api/admin/shipments?limit=50'),
      request('/api/admin/support')
    ]);
    shipmentsCache = list.shipments;
    document.querySelector('#stat-total').textContent = summary.total;
    document.querySelector('#stat-transit').textContent = summary.inTransit;
    document.querySelector('#stat-out').textContent = summary.outForDelivery;
    document.querySelector('#stat-delivered').textContent = summary.delivered;
    document.querySelector('#side-count').textContent = summary.total;
    supportThreadsCache = support.threads;
    document.querySelector('#support-count').textContent = supportThreadsCache.reduce((sum, thread) => sum + thread.unreadCount, 0);
    document.querySelector('#result-count').textContent = `(${list.total})`;
    renderRecent(shipmentsCache.slice(0, 6));
    renderShipments(shipmentsCache);
    renderSupportThreads();
  } catch (error) {
    if (error.status === 401) {
      loginScreen.classList.remove('hidden');
      adminShell.classList.add('hidden');
      loginError.textContent = 'Your session has expired. Please sign in again.';
      return;
    }
    showToast(error.message, true);
  }
}

function renderRecent(shipments) {
  const body = document.querySelector('#recent-table');
  document.querySelector('#recent-empty').classList.toggle('hidden', shipments.length > 0);
  body.innerHTML = shipments.map(shipment => `
    <tr>
      <td class="tracking-cell">${escapeHTML(shipment.trackingNumber)}</td>
      <td><span class="destination-cell"><strong>${escapeHTML(shipment.destination.city)}, ${escapeHTML(shipment.destination.country)}</strong><small>From ${escapeHTML(shipment.origin.city)}, ${escapeHTML(shipment.origin.country)}</small></span></td>
      <td><span class="status-pill ${statusClass(shipment.status)}">${escapeHTML(shipment.status)}</span></td>
      <td>${escapeHTML(dateShort(shipment.updatedAt))}</td>
      <td><button class="row-action" data-detail="${shipment._id}" aria-label="View shipment"><i data-lucide="arrow-up-right"></i></button></td>
    </tr>`).join('');
  renderIcons();
}

function renderShipments(shipments) {
  const body = document.querySelector('#shipments-table');
  document.querySelector('#shipments-empty').classList.toggle('hidden', shipments.length > 0);
  body.innerHTML = shipments.map(shipment => `
    <tr>
      <td class="tracking-cell">${escapeHTML(shipment.trackingNumber)}</td>
      <td>${escapeHTML(shipment.recipientName || '—')}</td>
      <td><span class="destination-cell"><strong>${escapeHTML(shipment.destination.city)}, ${escapeHTML(shipment.destination.country)}</strong><small>From ${escapeHTML(shipment.origin.city)}, ${escapeHTML(shipment.origin.country)}</small></span></td>
      <td><span class="status-pill ${statusClass(shipment.status)}">${escapeHTML(shipment.status)}</span></td>
      <td>${escapeHTML(dateShort(shipment.estimatedDelivery))}</td>
      <td><button class="row-action" data-edit="${shipment._id}" aria-label="Edit shipment" title="Edit shipment"><i data-lucide="pencil"></i> Edit</button><button class="row-action" data-detail="${shipment._id}" aria-label="Manage shipment"><i data-lucide="arrow-up-right"></i></button></td>
    </tr>`).join('');
  renderIcons();
}

function setView(view) {
  clearTimeout(supportPollTimer);
  activeView = view;
  document.querySelector('#overview-view').classList.toggle('hidden', view !== 'overview');
  document.querySelector('#shipments-view').classList.toggle('hidden', view !== 'shipments');
  document.querySelector('#support-view').classList.toggle('hidden', view !== 'support');
  const pageNames = { overview: 'Overview', shipments: 'Shipments', support: 'Support inbox' };
  document.querySelector('#page-title').textContent = pageNames[view];
  document.querySelector('#topbar-page').textContent = view === 'support' ? 'SUPPORT INBOX' : view.toUpperCase();
  document.querySelectorAll('.side-link').forEach(button => button.classList.toggle('active', button.dataset.view === view));
  if (view === 'support') {
    refreshSupportInbox().catch(error => showToast(error.message, true));
    scheduleSupportRefresh();
  }
}

function openShipmentForm(shipment) {
  const form = document.querySelector('#shipment-form');
  form.reset();
  clearPendingProofPhotos();
  activeProofShipment = shipment || null;
  const statusSelect = form.elements.status;
  statusSelect.querySelector('[data-legacy-status]')?.remove();
  if (shipment?.status && !Array.from(statusSelect.options).some(option => option.value === shipment.status)) {
    const option = document.createElement('option');
    option.value = shipment.status;
    option.textContent = shipment.status;
    option.dataset.legacyStatus = 'true';
    statusSelect.append(option);
  }
  form.elements.id.value = shipment?._id || '';
  form.elements.trackingNumber.value = shipment?.trackingNumber || '';
  form.elements.reference.value = shipment?.reference || '';
  form.elements.senderName.value = shipment?.senderName || '';
  form.elements.recipientName.value = shipment?.recipientName || '';
  form.elements.originCity.value = shipment?.origin?.city || '';
  form.elements.originCountry.value = shipment?.origin?.country || '';
  form.elements.originAddress.value = shipment?.origin?.address || '';
  form.elements.destinationCity.value = shipment?.destination?.city || '';
  form.elements.destinationCountry.value = shipment?.destination?.country || '';
  form.elements.destinationAddress.value = shipment?.destination?.address || '';
  form.elements.status.value = shipment?.status || 'Pending';
  form.elements.currentLocationCity.value = shipment?.currentLocation?.city || '';
  form.elements.currentLocationCountry.value = shipment?.currentLocation?.country || '';
  form.elements.progressPercent.value = shipment?.progressPercent ?? '';
  form.elements.service.value = shipment?.service || 'International priority';
  form.elements.weight.value = shipment?.weight ?? 0;
  form.elements.pieces.value = shipment?.pieces ?? 1;
  form.elements.description.value = shipment?.description || '';
  form.elements.estimatedDelivery.value = shipment?.estimatedDelivery ? new Date(shipment.estimatedDelivery).toISOString().slice(0, 10) : '';
  form.elements.notes.value = shipment?.notes || '';
  form.elements.clientNotes.value = shipment?.clientNotes || '';
  renderProofGallery(document.querySelector('#shipment-proof-photos'), shipment, true);
  document.querySelector('#modal-title').textContent = shipment ? 'Edit shipment' : 'Create shipment';
  document.querySelector('#save-shipment-button').innerHTML = shipment ? 'Save changes <i data-lucide="arrow-right"></i>' : 'Save shipment <i data-lucide="arrow-right"></i>';
  document.querySelector('#shipment-error').textContent = '';
  document.querySelector('#shipment-modal').classList.remove('hidden');
  renderIcons();
}

function proofPhotoUrl(shipment, photo) {
  return `/api/track/${encodeURIComponent(shipment.trackingNumber)}/proof-photos/${encodeURIComponent(photo.id || photo._id)}`;
}

function renderProofGallery(container, shipment, deferredUpload) {
  if (!container) return;
  const photos = shipment?.proofPhotos || [];
  const existing = photos.map(photo => `
    <article class="proof-photo-card">
      <img src="${escapeHTML(proofPhotoUrl(shipment, photo))}" alt="Package proof photo" loading="lazy">
      <div><span>${escapeHTML(photo.originalName || 'Package proof')}</span><button type="button" class="proof-photo-delete" data-proof-delete="${escapeHTML(photo.id || photo._id)}" data-proof-shipment="${escapeHTML(shipment._id)}">Delete</button></div>
    </article>`).join('');
  const pending = deferredUpload ? pendingProofPhotos.map((photo, index) => `
    <article class="proof-photo-card proof-photo-pending">
      <img src="${escapeHTML(photo.previewUrl)}" alt="Selected package proof photo preview">
      <div><span>${escapeHTML(photo.name)}</span><button type="button" class="proof-photo-delete" data-proof-remove="${index}">Remove</button></div>
    </article>`).join('') : '';
  const picker = deferredUpload ? '' : `
    <label class="proof-photo-picker">Add package photos <span class="optional">Images are resized before saving</span>
      <input type="file" data-proof-input="instant" data-proof-shipment="${escapeHTML(shipment._id)}" accept="image/*" multiple>
    </label>`;
  container.innerHTML = `${picker}<div class="proof-photo-list">${existing}${pending}</div>${!existing && !pending ? '<p class="empty-copy">No proof photos have been added.</p>' : ''}`;
}

function clearPendingProofPhotos() {
  pendingProofPhotos.forEach(photo => URL.revokeObjectURL(photo.previewUrl));
  pendingProofPhotos = [];
}

async function prepareProofPhoto(file) {
  const allowedTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'];
  if (!allowedTypes.includes(file.type)) {
    throw new Error(`${file.name} is not a supported image type.`);
  }
  if (!file.size || file.size > 10 * 1024 * 1024) {
    throw new Error(`${file.name} must be smaller than 10 MB.`);
  }
  const bitmap = await createImageBitmap(file);
  if (!bitmap.width || !bitmap.height || bitmap.width * bitmap.height > 40000000) {
    bitmap.close();
    throw new Error(`${file.name} has dimensions that are too large to process.`);
  }
  const canvas = document.createElement('canvas');
  let scale = Math.min(1, 1200 / bitmap.width);
  let result = null;
  for (let resize = 0; resize < 7 && !result; resize += 1) {
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.84, 0.76, 0.68, 0.6]) {
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
      if (blob && blob.size <= 500 * 1024) {
        result = blob;
        break;
      }
    }
    scale *= 0.85;
  }
  bitmap.close();
  canvas.width = 0;
  canvas.height = 0;
  if (!result) {
    throw new Error(`${file.name} could not be compressed below 500 KB.`);
  }
  return {
    blob: result,
    name: `${file.name.replace(/\.[^.]+$/, '').slice(0, 140) || 'package-proof'}.jpg`,
    previewUrl: URL.createObjectURL(result)
  };
}

async function uploadProofPhoto(shipmentId, photo) {
  const response = await fetch(`/api/admin/shipments/${encodeURIComponent(shipmentId)}/proof-photos`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'image/jpeg', 'X-File-Name': photo.name.replace(/[^\w.-]/g, '_') },
    body: photo.blob
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.message || 'The proof photo could not be uploaded.');
  return data.proofPhoto;
}

async function uploadPendingProofPhotos(shipmentId) {
  while (pendingProofPhotos.length) {
    const photo = pendingProofPhotos[0];
    await uploadProofPhoto(shipmentId, photo);
    URL.revokeObjectURL(photo.previewUrl);
    pendingProofPhotos.shift();
  }
}

function renderSupportThreads() {
  const list = document.querySelector('#support-thread-list');
  if (!supportThreadsCache.length) {
    list.innerHTML = '<div class="support-empty-admin">No client conversations yet. Messages sent from a shipment tracking page will appear here.</div>';
    return;
  }
  list.innerHTML = supportThreadsCache.map(thread => `
    <button class="support-thread-button ${thread.trackingNumber === activeSupportTrackingNumber ? 'active' : ''}" data-support-thread="${escapeHTML(thread.trackingNumber)}">
      <span class="support-thread-top"><strong>${escapeHTML(thread.trackingNumber)}</strong>${thread.unreadCount ? `<span class="support-unread-count">${thread.unreadCount}</span>` : `<time>${escapeHTML(dateShort(thread.latestMessage.createdAt))}</time>`}</span>
      <span class="support-thread-preview">${escapeHTML(thread.latestMessage.message)}</span>
      <span class="support-thread-customer">${escapeHTML(thread.latestMessage.senderName)}${thread.shipment?.recipientName ? ` · ${escapeHTML(thread.shipment.recipientName)}` : ''}</span>
    </button>`).join('');
}

async function openSupportThread(trackingNumber) {
  activeSupportTrackingNumber = trackingNumber;
  renderSupportThreads();
  try {
    const data = await request(`/api/admin/support/${encodeURIComponent(trackingNumber)}`);
    const form = document.querySelector('#support-admin-form');
    form.elements.trackingNumber.value = trackingNumber;
    form.elements.message.disabled = false;
    form.querySelector('button[type="submit"]').disabled = false;
    document.querySelector('#support-admin-error').textContent = '';
    document.querySelector('#support-admin-thread-head').innerHTML = `
      <strong>${escapeHTML(trackingNumber)} · ${escapeHTML(data.shipment.recipientName || 'Client')}</strong>
      <small>${escapeHTML(data.shipment.origin.city)}, ${escapeHTML(data.shipment.origin.country)} → ${escapeHTML(data.shipment.destination.city)}, ${escapeHTML(data.shipment.destination.country)}</small>`;
    renderAdminMessages(data.messages);
    await loadSupportThreads();
  } catch (error) {
    showToast(error.message, true);
  }
}

function renderAdminMessages(messages) {
  const container = document.querySelector('#support-admin-messages');
  container.innerHTML = messages.length
    ? messages.map(message => `<article class="support-message ${message.role === 'client' ? 'support-message-admin' : 'support-message-client'}"><div><strong>${escapeHTML(message.senderName)}</strong><time>${escapeHTML(dateTime(message.createdAt))}</time></div><p>${escapeHTML(message.message)}</p></article>`).join('')
    : '<div class="support-empty-admin">No messages in this conversation yet.</div>';
  container.scrollTop = container.scrollHeight;
}

async function loadSupportThreads() {
  const { threads } = await request('/api/admin/support');
  supportThreadsCache = threads;
  document.querySelector('#support-count').textContent = threads.reduce((sum, thread) => sum + thread.unreadCount, 0);
  renderSupportThreads();
}

function scheduleSupportRefresh() {
  clearTimeout(supportPollTimer);
  if (activeView !== 'support') return;
  supportPollTimer = setTimeout(async () => {
    try {
      await refreshSupportInbox();
    } catch (error) {
      showToast(error.message, true);
    }
    scheduleSupportRefresh();
  }, 15000);
}

async function refreshSupportInbox() {
  await loadSupportThreads();
  if (!activeSupportTrackingNumber) return;
  const data = await request(`/api/admin/support/${encodeURIComponent(activeSupportTrackingNumber)}`);
  if (activeView === 'support' && activeSupportTrackingNumber === data.shipment.trackingNumber) {
    renderAdminMessages(data.messages);
  }
  await loadSupportThreads();
}

async function openDetail(id) {
  try {
    const { shipment } = await request(`/api/admin/shipments/${id}`);
    const events = [...(shipment.checkpoints || [])].sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
    document.querySelector('#detail-title').textContent = shipment.trackingNumber;
    document.querySelector('#detail-content').innerHTML = `
      <div class="detail-meta">
        <div><span>Current status</span><strong><span class="status-pill ${statusClass(shipment.status)}">${escapeHTML(shipment.status)}</span></strong></div>
        <div><span>Route</span><strong>${escapeHTML(shipment.origin.city)}, ${escapeHTML(shipment.origin.country)} → ${escapeHTML(shipment.destination.city)}, ${escapeHTML(shipment.destination.country)}</strong></div>
        <div><span>Recipient</span><strong>${escapeHTML(shipment.recipientName || '—')}</strong></div>
        <div><span>Estimated delivery</span><strong>${escapeHTML(dateShort(shipment.estimatedDelivery))}</strong></div>
      </div>
      <div class="detail-section-title">PACKAGE PROOF PHOTOS</div>
      <div class="proof-photo-gallery" id="detail-proof-photos"></div>
      <div class="detail-section-title">MANUAL CHECKPOINT HISTORY</div>
      ${events.length ? events.map(event => `<div class="checkpoint-row"><strong>${escapeHTML(event.status)} · ${escapeHTML(event.location)}</strong><p>${escapeHTML(event.description)}</p><small>${escapeHTML(dateTime(event.timestamp))}</small></div>`).join('') : '<p class="empty-copy">No checkpoint updates have been added.</p>'}
      <div class="detail-actions"><button class="button button-navy" data-checkpoint="${shipment._id}"><i data-lucide="plus"></i> Add checkpoint</button><button class="button button-quiet" data-edit="${shipment._id}"><i data-lucide="pencil"></i> Edit details</button><button class="button button-quiet" data-delete="${shipment._id}"><i data-lucide="trash-2"></i> Delete</button></div>`;
    renderProofGallery(document.querySelector('#detail-proof-photos'), shipment, false);
    document.querySelector('#detail-modal').classList.remove('hidden');
    renderIcons();
  } catch (error) {
    showToast(error.message, true);
  }
}

function openCheckpointForm(id) {
  const form = document.querySelector('#checkpoint-form');
  form.reset();
  form.elements.shipmentId.value = id;
  form.elements.status.value = 'In Transit';
  document.querySelector('#checkpoint-error').textContent = '';
  document.querySelector('#detail-modal').classList.add('hidden');
  document.querySelector('#checkpoint-modal').classList.remove('hidden');
}

function showToast(message, isError = false) {
  clearTimeout(toastTimer);
  toast.textContent = message;
  toast.classList.toggle('error', isError);
  toast.classList.add('visible');
  toastTimer = setTimeout(() => toast.classList.remove('visible'), 3200);
}

loginForm.addEventListener('submit', async event => {
  event.preventDefault();
  loginError.textContent = '';
  const formData = new FormData(loginForm);
  try {
    const data = await request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: formData.get('email'), password: formData.get('password') })
    });
    loginForm.reset();
    showConsole(data.email);
  } catch (error) {
    loginError.textContent = error.message;
  }
});

document.querySelector('#logout-button').addEventListener('click', async () => {
  try {
    await request('/api/auth/logout', { method: 'POST', body: '{}' });
    loginScreen.classList.remove('hidden');
    adminShell.classList.add('hidden');
  } catch (error) {
    showToast(error.message, true);
  }
});

document.querySelectorAll('.side-link').forEach(button => button.addEventListener('click', () => setView(button.dataset.view)));
document.querySelectorAll('[data-view="shipments"]').forEach(button => button.addEventListener('click', () => setView('shipments')));
document.querySelectorAll('#new-shipment-button,[data-create]').forEach(button => button.addEventListener('click', () => openShipmentForm()));
document.querySelectorAll('[data-close]').forEach(button => button.addEventListener('click', () => {
  const backdrop = button.closest('.modal-backdrop');
  backdrop.classList.add('hidden');
  if (backdrop.id === 'shipment-modal') clearPendingProofPhotos();
}));
document.querySelectorAll('.modal-backdrop').forEach(backdrop => backdrop.addEventListener('click', event => {
  if (event.target === backdrop) {
    backdrop.classList.add('hidden');
    if (backdrop.id === 'shipment-modal') clearPendingProofPhotos();
  }
}));

document.querySelector('#shipment-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const data = new FormData(form);
  const id = data.get('id');
  const body = {
    trackingNumber: data.get('trackingNumber').trim() || undefined,
    reference: data.get('reference'),
    senderName: data.get('senderName'),
    recipientName: data.get('recipientName'),
    origin: {
      city: data.get('originCity'),
      country: data.get('originCountry'),
      address: data.get('originAddress')
    },
    destination: {
      city: data.get('destinationCity'),
      country: data.get('destinationCountry'),
      address: data.get('destinationAddress')
    },
    service: data.get('service'),
    weight: Number(data.get('weight')),
    pieces: Number(data.get('pieces')),
    description: data.get('description'),
    status: data.get('status'),
    currentLocation: {
      city: data.get('currentLocationCity'),
      country: data.get('currentLocationCountry')
    },
    progressPercent: optionalNumber(data.get('progressPercent')),
    estimatedDelivery: data.get('estimatedDelivery') || null,
    notes: data.get('notes'),
    clientNotes: data.get('clientNotes')
  };
  if (!body.trackingNumber) delete body.trackingNumber;
  const button = document.querySelector('#save-shipment-button');
  button.disabled = true;
  try {
    const result = await request(id ? `/api/admin/shipments/${id}` : '/api/admin/shipments', {
      method: id ? 'PATCH' : 'POST',
      body: JSON.stringify(body)
    });
    const shipmentId = result.shipment._id;
    form.elements.id.value = shipmentId;
    activeProofShipment = result.shipment;
    try {
      await uploadPendingProofPhotos(shipmentId);
    } catch (error) {
      document.querySelector('#shipment-error').textContent = `Shipment saved, but a proof photo could not be uploaded: ${error.message}`;
      await refreshData();
      return;
    }
    document.querySelector('#shipment-modal').classList.add('hidden');
    clearPendingProofPhotos();
    showToast(id ? 'Shipment details saved.' : 'Shipment created.');
    await refreshData();
    if (id && !adminShell.classList.contains('hidden')) {
      await openDetail(shipmentId);
    }
  } catch (error) {
    document.querySelector('#shipment-error').textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

document.querySelector('#checkpoint-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const data = new FormData(form);
  const checkpoint = {
    location: data.get('location').trim(),
    description: data.get('description').trim(),
    status: data.get('status'),
    timestamp: data.get('timestamp') ? new Date(data.get('timestamp')).toISOString() : undefined
  };
  try {
    const result = await request(`/api/admin/shipments/${data.get('shipmentId')}/checkpoints`, {
      method: 'POST',
      body: JSON.stringify(checkpoint)
    });
    document.querySelector('#checkpoint-modal').classList.add('hidden');
    showToast(checkpoint.status === 'Delivered / Completed' ? 'Delivery confirmation recorded.' : 'Shipment milestone updated.');
    await refreshData();
    openDetail(result.shipment._id);
  } catch (error) {
    document.querySelector('#checkpoint-error').textContent = error.message;
  }
});

document.querySelector('#shipment-search').addEventListener('input', event => {
  const query = event.target.value.trim().toLowerCase();
  const filtered = shipmentsCache.filter(shipment => [
    shipment.trackingNumber,
    shipment.reference,
    shipment.recipientName,
    shipment.destination.city
  ].some(value => String(value || '').toLowerCase().includes(query)));
  document.querySelector('#result-count').textContent = `(${filtered.length})`;
  renderShipments(filtered);
});

document.addEventListener('change', async event => {
  const input = event.target.closest('[data-proof-input]');
  if (!input || !input.files.length) return;
  const files = Array.from(input.files);
  input.value = '';
  if (input.dataset.proofInput === 'deferred') {
    try {
      for (const file of files) pendingProofPhotos.push(await prepareProofPhoto(file));
      renderProofGallery(document.querySelector('#shipment-proof-photos'), activeProofShipment, true);
      document.querySelector('#shipment-error').textContent = '';
    } catch (error) {
      renderProofGallery(document.querySelector('#shipment-proof-photos'), activeProofShipment, true);
      document.querySelector('#shipment-error').textContent = error.message;
    }
    return;
  }

  const shipmentId = input.dataset.proofShipment;
  try {
    for (const file of files) {
      const photo = await prepareProofPhoto(file);
      try {
        await uploadProofPhoto(shipmentId, photo);
      } finally {
        URL.revokeObjectURL(photo.previewUrl);
      }
    }
    showToast('Package proof photo(s) saved.');
  } catch (error) {
    showToast(error.message, true);
  }
  await openDetail(shipmentId);
});

document.addEventListener('click', async event => {
  const detail = event.target.closest('[data-detail]');
  const checkpoint = event.target.closest('[data-checkpoint]');
  const edit = event.target.closest('[data-edit]');
  const deleteButton = event.target.closest('[data-delete]');
  const proofDelete = event.target.closest('[data-proof-delete]');
  const pendingRemove = event.target.closest('[data-proof-remove]');
  const supportThread = event.target.closest('[data-support-thread]');
  if (detail) openDetail(detail.dataset.detail);
  if (checkpoint) openCheckpointForm(checkpoint.dataset.checkpoint);
  if (supportThread) openSupportThread(supportThread.dataset.supportThread);
  if (pendingRemove) {
    const [photo] = pendingProofPhotos.splice(Number(pendingRemove.dataset.proofRemove), 1);
    if (photo) URL.revokeObjectURL(photo.previewUrl);
    renderProofGallery(document.querySelector('#shipment-proof-photos'), activeProofShipment, true);
  }
  if (proofDelete) {
    try {
      await request(`/api/admin/shipments/${encodeURIComponent(proofDelete.dataset.proofShipment)}/proof-photos/${encodeURIComponent(proofDelete.dataset.proofDelete)}`, { method: 'DELETE' });
      if (document.querySelector('#shipment-modal').classList.contains('hidden')) {
        await openDetail(proofDelete.dataset.proofShipment);
      } else {
        const { shipment } = await request(`/api/admin/shipments/${encodeURIComponent(proofDelete.dataset.proofShipment)}`);
        activeProofShipment = shipment;
        renderProofGallery(document.querySelector('#shipment-proof-photos'), shipment, true);
        showToast('Package proof photo deleted.');
      }
    } catch (error) {
      showToast(error.message, true);
    }
  }
  if (edit) {
    try {
      const { shipment } = await request(`/api/admin/shipments/${encodeURIComponent(edit.dataset.edit)}`);
      document.querySelector('#detail-modal').classList.add('hidden');
      openShipmentForm(shipment);
    } catch (error) {
      showToast(error.message, true);
    }
  }
  if (deleteButton) {
    const id = deleteButton.dataset.delete;
    if (!confirm('Delete this shipment, its checkpoint history, and proof photos? This cannot be undone.')) return;
    try {
      await request(`/api/admin/shipments/${id}`, { method: 'DELETE' });
      document.querySelector('#detail-modal').classList.add('hidden');
      showToast('Shipment deleted.');
      await refreshData();
    } catch (error) {
      showToast(error.message, true);
    }
  }
});

document.querySelector('#support-admin-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const data = new FormData(form);
  const message = String(data.get('message') || '').trim();
  if (!message) return;
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  document.querySelector('#support-admin-error').textContent = '';
  try {
    await request(`/api/admin/support/${encodeURIComponent(data.get('trackingNumber'))}`, {
      method: 'POST',
      body: JSON.stringify({ message })
    });
    form.elements.message.value = '';
    await openSupportThread(data.get('trackingNumber'));
    showToast('Reply sent to the client.');
  } catch (error) {
    document.querySelector('#support-admin-error').textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

function optionalNumber(value) {
  if (value === '' || value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

initialize();
