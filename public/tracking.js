const trackingForm = document.querySelector('#tracking-form');
const trackingResult = document.querySelector('#tracking-result');
const mobileMenuButton = document.querySelector('#mobile-menu-button');
const mainNavigation = document.querySelector('#main-navigation');
const dateLabel = value => value ? new Date(value).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : 'Pending confirmation';
const dateTimeLabel = value => value ? new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '';
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const statusClass = status => String(status || '').toLowerCase().replace(/\s+/g, '-');
const renderIcons = () => window.lucide?.createIcons();
let activeTrackingNumber = null;
let supportRefreshTimer;

document.querySelector('#year').textContent = new Date().getFullYear();
renderIcons();

function setMobileMenuOpen(isOpen) {
  mobileMenuButton.setAttribute('aria-expanded', String(isOpen));
  mobileMenuButton.setAttribute('aria-label', isOpen ? 'Close navigation' : 'Open navigation');
  mainNavigation.classList.toggle('is-open', isOpen);
  mobileMenuButton.innerHTML = `<i data-lucide="${isOpen ? 'x' : 'menu'}"></i>`;
  renderIcons();
}

mobileMenuButton.addEventListener('click', () => {
  const isExpanded = mobileMenuButton.getAttribute('aria-expanded') === 'true';
  setMobileMenuOpen(!isExpanded);
});

mainNavigation.querySelectorAll('a').forEach(link => {
  link.addEventListener('click', () => setMobileMenuOpen(false));
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && mobileMenuButton.getAttribute('aria-expanded') === 'true') {
    setMobileMenuOpen(false);
    mobileMenuButton.focus();
  }
});

window.addEventListener('resize', () => {
  if (window.innerWidth > 700 && mobileMenuButton.getAttribute('aria-expanded') === 'true') {
    setMobileMenuOpen(false);
  }
});

trackingForm.addEventListener('submit', async event => {
  event.preventDefault();
  const trackingNumber = trackingForm.elements.trackingNumber.value.trim();
  if (!trackingNumber) return;
  clearTimeout(supportRefreshTimer);
  activeTrackingNumber = null;
  trackingResult.innerHTML = '<div class="tracking-error" style="background:#fff;color:#566870;border-color:#8ba943">Looking up your shipment…</div>';
  try {
    const response = await fetch(`/api/track/${encodeURIComponent(trackingNumber)}`);
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || 'Unable to find that shipment.');
    renderShipment(data);
    loadSupportMessages(data.trackingNumber);
  } catch (error) {
    trackingResult.innerHTML = `<div class="tracking-error">${escapeHTML(error.message)}</div>`;
  }
});

function renderShipment(shipment) {
  const events = [...(shipment.checkpoints || [])].sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
  const deliveredAt = shipment.deliveryConfirmation?.deliveredAt || shipment.actualDelivery;
  const latestCheckpoint = [...events].reverse().find(isValidCoordinate);
  const eventList = [...events].reverse();
  const eventsMarkup = eventList.length
    ? eventList.slice(0, 8).map(event => `<div class="track-event"><span class="track-dot"></span><div><b>${escapeHTML(event.description)}</b><small>${escapeHTML(event.location)} · ${escapeHTML(dateTimeLabel(event.timestamp))}</small></div></div>`).join('')
    : '<div class="track-event"><span class="track-dot"></span><div><b>Shipment record created</b><small>Confirmed checkpoints will appear here.</small></div></div>';
  activeTrackingNumber = shipment.trackingNumber;
  clearTimeout(supportRefreshTimer);

  trackingResult.innerHTML = `
    <div class="tracking-dashboard">
      <div class="tracking-overview">
        <div class="tracking-overview-head"><div><small>Tracking ID</small><strong>${escapeHTML(shipment.trackingNumber)}</strong></div><span class="track-status ${statusClass(shipment.status)}">${escapeHTML(shipment.status)}</span></div>
        <div class="tracking-route">
          <div><strong>${escapeHTML(shipment.origin.city)}</strong><small>${escapeHTML(shipment.origin.country)}</small></div>
          <div class="route-arrow"><i data-lucide="arrow-right"></i></div>
          <div style="text-align:right"><strong>${escapeHTML(shipment.destination.city)}</strong><small>${escapeHTML(shipment.destination.country)}</small></div>
        </div>
        <div class="tracking-facts">
          <div><small>Service</small><strong>${escapeHTML(shipment.service || 'Freight service')}</strong></div>
          <div><small>Pieces</small><strong>${escapeHTML(shipment.pieces || 1)}</strong></div>
          <div><small>Weight</small><strong>${escapeHTML(shipment.weight || 0)} kg</strong></div>
          <div><small>${deliveredAt ? 'Delivered' : 'Estimated delivery'}</small><strong>${escapeHTML(dateLabel(deliveredAt || shipment.estimatedDelivery))}</strong></div>
        </div>
      </div>
      ${renderRouteMap(shipment, events, latestCheckpoint)}
      <section class="tracking-people" aria-label="Shipment parties and addresses">
        <article><span class="party-icon"><i data-lucide="send"></i></span><div><small>SENDER / SHIPPER</small><strong>${escapeHTML(shipment.senderName || 'Sender')}</strong><p>${formatAddress(shipment.origin)}</p></div></article>
        <article><span class="party-icon"><i data-lucide="package-check"></i></span><div><small>RECEIVER / CONSIGNEE</small><strong>${escapeHTML(shipment.recipientName || 'Receiver')}</strong><p>${formatAddress(shipment.destination)}</p></div></article>
      </section>
      <section class="tracking-history">
        <div class="tracking-subhead"><div><small>SHIPMENT ACTIVITY</small><h3>Milestone history</h3></div></div>
        <div class="track-events">${eventsMarkup}</div>
      </section>
      <section class="support-chat" id="support-chat">
        <header class="support-chat-header"><div><span class="support-online"></span><span><strong>Navis client support</strong><small>Replies are linked to this tracking ID</small></span></div><i data-lucide="messages-square"></i></header>
        <div class="support-message-list" id="support-message-list" aria-live="polite"><div class="support-loading">Loading your support conversation…</div></div>
        <form class="support-form" id="support-form">
          <label class="sr-only" for="support-sender-name">Your name</label>
          <input id="support-sender-name" name="senderName" maxlength="120" placeholder="Your name (optional)">
          <label class="sr-only" for="support-message-input">Message to support</label>
          <textarea id="support-message-input" name="message" rows="2" maxlength="2000" placeholder="Ask us about this shipment…" required></textarea>
          <button class="button button-navy" type="submit">Send message <i data-lucide="arrow-up-right"></i></button>
          <div class="support-form-error" id="support-form-error" role="alert"></div>
        </form>
      </section>
    </div>`;
  renderIcons();
  document.querySelector('#support-form').addEventListener('submit', sendSupportMessage);
}

function isValidCoordinate(place) {
  return place?.latitude !== null && place?.latitude !== undefined && place?.latitude !== '' &&
    place?.longitude !== null && place?.longitude !== undefined && place?.longitude !== '' &&
    Number.isFinite(Number(place.latitude)) &&
    Number.isFinite(Number(place?.longitude)) &&
    Number(place.latitude) >= -90 && Number(place.latitude) <= 90 &&
    Number(place.longitude) >= -180 && Number(place.longitude) <= 180;
}

function mapPoint(place) {
  return {
    x: ((Number(place.longitude) + 180) / 360) * 1000,
    y: ((90 - Number(place.latitude)) / 180) * 440
  };
}

function renderRouteMap(shipment, events, latestCheckpoint) {
  const originValid = isValidCoordinate(shipment.origin);
  const destinationValid = isValidCoordinate(shipment.destination);
  if (!originValid || !destinationValid) {
    return `<section class="route-map-card"><div class="tracking-subhead"><div><small>ROUTE OVERVIEW</small><h3>Movement map</h3></div></div><div class="map-unavailable"><i data-lucide="map-pinned"></i><p>Map locations are not set for this shipment yet.</p><small>Your operations team can add coordinates to the shipment record.</small></div></section>`;
  }

  const origin = mapPoint(shipment.origin);
  const destination = mapPoint(shipment.destination);
  const locationEvents = events.filter(event => isValidCoordinate(event));
  const points = [origin, ...locationEvents.map(mapPoint)];
  const currentPoint = points[points.length - 1];
  const route = [currentPoint, destination];
  const progressPath = points.map((point, index) => `${index ? 'L' : 'M'} ${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join(' ');
  const remainingPath = route.map((point, index) => `${index ? 'L' : 'M'} ${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join(' ');
  const positionName = latestCheckpoint?.location || shipment.origin.city;

  return `
    <section class="route-map-card">
      <div class="tracking-subhead"><div><small>ROUTE VISUALIZATION</small><h3>Shipment movement</h3></div></div>
      <div class="route-map">
        <svg viewBox="0 0 1000 440" role="img" aria-label="Shipment route map from ${escapeHTML(shipment.origin.city)} to ${escapeHTML(shipment.destination.city)}">
          <defs><pattern id="map-grid" width="50" height="44" patternUnits="userSpaceOnUse"><path d="M 50 0 L 0 0 0 44" fill="none" stroke="#315066" stroke-width="1"/></pattern></defs>
          <rect width="1000" height="440" fill="#102f46"/><rect width="1000" height="440" fill="url(#map-grid)"/>
          <g class="map-land">
            <path d="M91 80l32-25 45 4 25-12 42 13 32 30-7 27 24 16-9 25 15 23-25 15-24 47-31 13-27-20-26 13-21-19-20 1-24-29-34-12-5-27-26-16 13-28-12-23z"/>
            <path d="M267 237l32 10 18 32-4 33 18 32-14 40-20 37-19-22-12-48-18-32 10-35-9-27z"/>
            <path d="M325 67l22-16 26 11 8 25-18 17-28-9z"/>
            <path d="M464 95l26-19 38 3 18 20 34-1 35 14 29-8 39 15 40-6 28 20-21 25-37 1-20 23-41-4-31 18-21-14-31 14-27-20-27 4-23-23-35-10-19-24z"/>
            <path d="M489 205l39-12 43 17 26 30-13 39-22 30-17 42-29 30-22-27-3-39-21-26 12-36-16-26z"/>
            <path d="M644 209l20-11 20 12 11 26-23 13-25-14z"/>
            <path d="M746 295l32-18 42 8 34 29-14 31-37 5-30-14-31-13z"/>
            <path d="M874 353l24-12 24 11-2 17-31 8z"/>
          </g>
          <path class="map-route-remaining" d="${remainingPath}"/>
          <path class="map-route-progress" d="${progressPath}"/>
          <circle class="map-origin" cx="${origin.x}" cy="${origin.y}" r="8"/>
          <circle class="map-destination" cx="${destination.x}" cy="${destination.y}" r="8"/>
          <g class="map-vehicle" transform="translate(${currentPoint.x},${currentPoint.y})" aria-label="Last confirmed checkpoint: ${escapeHTML(positionName)}">
            <circle r="19"/><path d="M-11 5v-9h12l5 4h5v5h-2a3 3 0 0 1-6 0h-6a3 3 0 0 1-6 0h-2zm12-7v4h7v-2h-4l-3-2zm-9 6a1.4 1.4 0 1 0 2.8 0 1.4 1.4 0 0 0-2.8 0zm12 0a1.4 1.4 0 1 0 2.8 0 1.4 1.4 0 0 0-2.8 0z"/></g>
          <text class="map-label" x="${origin.x + 13}" y="${origin.y - 13}">${escapeHTML(shipment.origin.city)}</text>
          <text class="map-label" x="${destination.x + 13}" y="${destination.y - 13}">${escapeHTML(shipment.destination.city)}</text>
        </svg>
      </div>
      <div class="map-caption"><span><i class="map-key map-key-progress"></i> Recorded movement</span><span><i class="map-key map-key-remaining"></i> Remaining route</span><strong><i data-lucide="map-pin"></i> Last checkpoint: ${escapeHTML(positionName)}</strong></div>
      <p class="map-disclaimer">Position and red route progress reflect the latest coordinates entered by the Navis operations team. This is not live GPS tracking.</p>
    </section>`;
}

function formatAddress(place) {
  return [place.address, place.city, place.country].filter(Boolean).map(escapeHTML).join('<br>') || 'Address not provided';
}

async function loadSupportMessages(trackingNumber) {
  clearTimeout(supportRefreshTimer);
  try {
    const response = await fetch(`/api/track/${encodeURIComponent(trackingNumber)}/support`);
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || 'Support chat is unavailable.');
    if (activeTrackingNumber !== trackingNumber) return;
    renderSupportMessages(data.messages);
    supportRefreshTimer = setTimeout(() => loadSupportMessages(trackingNumber), 15000);
  } catch (error) {
    const messageList = document.querySelector('#support-message-list');
    if (messageList && activeTrackingNumber === trackingNumber) {
      messageList.innerHTML = `<p class="support-load-error">${escapeHTML(error.message)}</p>`;
    }
  }
}

function renderSupportMessages(messages) {
  const messageList = document.querySelector('#support-message-list');
  if (!messageList) return;
  messageList.innerHTML = messages.length
    ? messages.map(message => `<article class="support-message ${message.role === 'client' ? 'support-message-client' : 'support-message-admin'}"><div><strong>${escapeHTML(message.senderName)}</strong><time>${escapeHTML(dateTimeLabel(message.createdAt))}</time></div><p>${escapeHTML(message.message)}</p></article>`).join('')
    : '<p class="support-empty">Ask our team about this consignment. Replies will appear here.</p>';
  messageList.scrollTop = messageList.scrollHeight;
}

async function sendSupportMessage(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  const formData = new FormData(form);
  const message = String(formData.get('message') || '').trim();
  if (!message || !activeTrackingNumber) return;
  button.disabled = true;
  document.querySelector('#support-form-error').textContent = '';
  try {
    const response = await fetch(`/api/track/${encodeURIComponent(activeTrackingNumber)}/support`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ senderName: formData.get('senderName'), message })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || 'Your message could not be sent.');
    form.elements.message.value = '';
    await loadSupportMessages(activeTrackingNumber);
  } catch (error) {
    document.querySelector('#support-form-error').textContent = error.message;
  } finally {
    button.disabled = false;
  }
}
