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
let shipmentRefreshTimer;
let activeShipmentUpdatedAt = null;
let routeMapInstance = null;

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
  clearTimeout(shipmentRefreshTimer);
  activeTrackingNumber = null;
  activeShipmentUpdatedAt = null;
  trackingResult.innerHTML = '<div class="tracking-error" style="background:#fff;color:#566870;border-color:#8ba943">Looking up your shipment…</div>';
  try {
    const response = await fetch(`/api/track/${encodeURIComponent(trackingNumber)}`);
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || 'Unable to find that shipment.');
    renderShipment(data);
    loadSupportMessages(data.trackingNumber);
    scheduleShipmentRefresh(data.trackingNumber);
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
    ? eventList.map(event => `<div class="track-event"><span class="track-dot"></span><div><b>${escapeHTML(event.description)}</b><small>${escapeHTML(event.status)} · ${escapeHTML(event.location)} · ${escapeHTML(dateTimeLabel(event.timestamp))}</small></div></div>`).join('')
    : '<div class="track-event"><span class="track-dot"></span><div><b>Shipment record created</b><small>Confirmed checkpoints will appear here.</small></div></div>';
  const currentLocation = [
    shipment.currentLocation?.city,
    shipment.currentLocation?.country
  ].filter(Boolean).join(', ') || events[events.length - 1]?.location || 'Not available';
  const proofPhotos = shipment.proofPhotos || [];
  const proofPhotosMarkup = proofPhotos.length
    ? proofPhotos.map(photo => {
      const url = `/api/track/${encodeURIComponent(shipment.trackingNumber)}/proof-photos/${encodeURIComponent(photo.id)}`;
      return `<article class="proof-photo-client"><img src="${escapeHTML(url)}" alt="Package proof photo" loading="lazy"><a class="button button-navy" href="${escapeHTML(url)}" download="${escapeHTML(photo.originalName || 'package-proof.jpg')}">Save photo / Download <i data-lucide="download"></i></a></article>`;
    }).join('')
    : '<p class="empty-copy">No package proof photos are available yet.</p>';
  activeTrackingNumber = shipment.trackingNumber;
  activeShipmentUpdatedAt = shipment.updatedAt || null;
  clearTimeout(supportRefreshTimer);
  clearTimeout(shipmentRefreshTimer);
  if (routeMapInstance) {
    routeMapInstance.remove();
    routeMapInstance = null;
  }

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
      <section class="tracking-shipment-details">
        <div class="tracking-subhead"><div><small>SHIPMENT DETAILS</small><h3>Package &amp; delivery information</h3></div></div>
        <div class="shipment-detail-grid">
          <div><small>Current location</small><strong>${escapeHTML(currentLocation)}</strong></div>
          <div><small>Package contents</small><strong>${escapeHTML(shipment.description || 'Not provided')}</strong></div>
        </div>
        ${shipment.clientNotes ? `<p class="tracking-client-notes"><strong>Note from our team</strong>${escapeHTML(shipment.clientNotes)}</p>` : ''}
      </section>
      <section class="tracking-proof-photos">
        <div class="tracking-subhead"><div><small>PACKAGE PHOTOS</small><h3>Proof of package</h3></div></div>
        <div class="proof-photo-client-grid">${proofPhotosMarkup}</div>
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
  initializeRouteMap(shipment, events);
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

async function geocodeTrackingLocation(place) {
  if (!place) return null;
  const address = String(place.address || '').trim();
  const city = String(place.city || place.location || '').trim();
  let country = String(place.country || '').trim()
    .replace(/\bUnited\s+state\b/gi, 'United States')
    .replace(/\bU\.?S\.?A\.?\b/gi, 'United States');
  const code = String(place.code || '').trim();
  const queries = [];
  [ [address, city, country].filter(Boolean).join(', '),
    [city, country].filter(Boolean).join(', '),
    [code, city].filter(Boolean).join(', '),
    [code, country].filter(Boolean).join(', '),
    city
  ].forEach(query => {
    const normalized = String(query || '').replace(/\s+/g, ' ').trim();
    if (normalized && !queries.includes(normalized)) queries.push(normalized);
  });
  for (const query of queries) {
    try {
      const response = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&addressdetails=1&q=${encodeURIComponent(query)}`, {
        headers: { 'Accept-Language': 'en' }
      });
      if (!response.ok) continue;
      const results = await response.json();
      const match = Array.isArray(results) ? results[0] : null;
      if (!match) continue;
      const resolved = { latitude: Number(match.lat), longitude: Number(match.lon) };
      if (isValidCoordinate(resolved)) return resolved;
    } catch (error) {
      // Try the next fallback query.
    }
  }
  return null;
}

function renderRouteMap(shipment, events, latestCheckpoint) {
  const originValid = isValidCoordinate(shipment.origin);
  const destinationValid = isValidCoordinate(shipment.destination);
  if (!originValid || !destinationValid) {
    return `<section class="route-map-card"><div class="tracking-subhead"><div><small>ROUTE OVERVIEW</small><h3>Movement map</h3></div></div><div class="map-unavailable"><i data-lucide="map-pinned"></i><p>Map locations are not available yet.</p><small>The route will appear when shipment addresses can be matched.</small></div></section>`;
  }

  return `
    <section class="route-map-card">
      <div class="tracking-subhead map-heading"><div><small>ROUTE VISUALIZATION</small><h3>Shipment movement</h3></div>
        <div class="map-view-switch" role="group" aria-label="Map style">
          <button type="button" data-map-view="satellite" aria-pressed="true">Satellite</button>
          <button type="button" data-map-view="street" aria-pressed="false">Street</button>
          <button type="button" data-map-view="hybrid" aria-pressed="false">Hybrid</button>
        </div>
      </div>
      <div id="shipment-map" class="leaflet-map" role="region" aria-label="Interactive shipment route map"></div>
      <div class="map-caption"><span><i class="map-key map-key-progress"></i> Covered route</span><span><i class="map-key map-key-remaining"></i> Remaining route</span><strong><i data-lucide="car-front"></i> Current location: ${escapeHTML(shipment.currentLocation?.city || latestCheckpoint?.location || shipment.origin.city)}${shipment.currentLocation?.country ? `, ${escapeHTML(shipment.currentLocation.country)}` : ''}</strong></div>
      <div class="map-route-message" role="status" aria-live="polite"></div>
    </section>`;
}

const imageryTiles = () => L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
  attribution: 'Tiles &copy; Esri',
  maxNativeZoom: 19,
  maxZoom: 21
});

function initializeRouteMap(shipment, events) {
  const mapElement = document.querySelector('#shipment-map');
  if (!mapElement) return;
  if (!window.L) {
    mapElement.innerHTML = '<p class="map-load-error">The interactive map library could not be loaded. Please check your connection and reload.</p>';
    return;
  }

  const map = L.map(mapElement, { zoomControl: true, scrollWheelZoom: true, zoomSnap: .5, zoomDelta: .5, maxZoom: 21 });
  routeMapInstance = map;
  const satellite = imageryTiles();
  const streets = L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', {
    attribution: '&copy; OpenStreetMap contributors &copy; CARTO',
    subdomains: 'abcd',
    maxNativeZoom: 19,
    maxZoom: 21
  });
  map.createPane('referencePane');
  map.getPane('referencePane').style.zIndex = 450;
  const transportation = L.tileLayer('https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}', {
    attribution: 'Roads &copy; Esri',
    maxNativeZoom: 19,
    maxZoom: 21,
    pane: 'referencePane'
  });
  const labels = L.tileLayer('https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', {
    attribution: 'Labels &copy; Esri',
    maxNativeZoom: 19,
    maxZoom: 21,
    pane: 'referencePane'
  });
  const views = {
    satellite: { base: satellite, overlays: [] },
    street: { base: streets, overlays: [] },
    hybrid: { base: satellite, overlays: [transportation, labels] }
  };
  let activeBaseLayer = null;
  let activeOverlayLayers = [];

  map.setView([Number(shipment.origin.latitude), Number(shipment.origin.longitude)], 4);
  const selectMapView = view => {
    if (activeBaseLayer && map.hasLayer(activeBaseLayer)) map.removeLayer(activeBaseLayer);
    activeOverlayLayers.forEach(layer => {
      if (map.hasLayer(layer)) map.removeLayer(layer);
    });
    activeBaseLayer = views[view].base;
    activeOverlayLayers = views[view].overlays;
    activeBaseLayer.addTo(map);
    activeOverlayLayers.forEach(layer => layer.addTo(map));
    mapElement.closest('.route-map-card').querySelectorAll('[data-map-view]').forEach(option => {
      option.setAttribute('aria-pressed', String(option.dataset.mapView === view));
    });
    requestAnimationFrame(() => map.invalidateSize({ pan: false }));
  };
  mapElement.closest('.route-map-card').querySelectorAll('[data-map-view]').forEach(button => {
    button.addEventListener('click', () => selectMapView(button.dataset.mapView));
  });
  selectMapView('satellite');

  const sortedEvents = [...events].sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
  const stops = [shipment.origin, ...sortedEvents.filter(isValidCoordinate), shipment.destination];
  const stopCoordinates = stops.map(place => [Number(place.latitude), Number(place.longitude)]);
  const currentLocation = shipment.currentLocation?.city || shipment.currentLocation?.country
    ? shipment.currentLocation
    : [...sortedEvents].reverse().find(isValidCoordinate) || shipment.origin;
  const currentLocationName = String(currentLocation.city || currentLocation.location || '').toLowerCase();
  const matchingCheckpoint = [...sortedEvents].reverse().find(event =>
    isValidCoordinate(event) &&
    String(event.location || '').toLowerCase() === currentLocationName
  );
  const matchingEndpoint = [shipment.origin, shipment.destination].find(place =>
    isValidCoordinate(place) && place.city.toLowerCase() === currentLocationName
  );
  const progressPercent = Number(shipment.progressPercent);
  const hasProgress = Number.isFinite(progressPercent) && progressPercent >= 0 && progressPercent <= 100;
  const inferredProgress = {
    Pending: 0,
    Incomplete: 0,
    'Order Confirmed': 5,
    'Picked Up': 20,
    'In Transit': 45,
    'Arrived at Sorting Hub': 55,
    'Departed Hub': 65,
    'Customs Clearance': 70,
    'Customs Hold': 60,
    'On Hold': 50,
    'Exception / Delay': 50,
    'Out for Delivery': 90,
    'Delivered / Completed': 100,
    Failed: 50,
    'Returned to Sender': 0,
    Cancelled: 0,
    'Label created': 0,
    'In transit': 45,
    'At customs': 70,
    'Out for delivery': 90,
    Delivered: 100,
    Exception: 50
  }[shipment.status];
  const hasLocationCoordinates = isValidCoordinate(shipment.currentLocation) ||
    Boolean(matchingCheckpoint || matchingEndpoint) || sortedEvents.some(isValidCoordinate);
  const routeProgress = hasProgress
    ? progressPercent
    : !hasLocationCoordinates && Number.isFinite(inferredProgress)
      ? inferredProgress
      : null;
  const currentLocationLabel = [
    currentLocation.city || currentLocation.location,
    currentLocation.country
  ].filter(Boolean).join(', ') || 'Last confirmed checkpoint';
  const message = mapElement.closest('.route-map-card').querySelector('.map-route-message');
  (async () => {
    const latestCheckpoint = [...sortedEvents].reverse().find(event =>
      String(event.location || '').trim()
    ) || null;
    const checkpointLocation = latestCheckpoint ? {
      city: latestCheckpoint.location,
      country: shipment.destination?.country || shipment.origin?.country || '',
      latitude: latestCheckpoint.latitude,
      longitude: latestCheckpoint.longitude
    } : null;
    const hasEnteredCurrentLocation = Boolean(
      String(shipment.currentLocation?.city || '').trim() ||
      String(shipment.currentLocation?.country || '').trim()
    );
    let exactCurrentLocation = checkpointLocation && isValidCoordinate(checkpointLocation)
      ? checkpointLocation
      : isValidCoordinate(shipment.currentLocation)
        ? shipment.currentLocation
        : matchingEndpoint || null;
    if (checkpointLocation && !exactCurrentLocation) {
      const resolved = await geocodeTrackingLocation(checkpointLocation);
      exactCurrentLocation = resolved
        ? { ...checkpointLocation, ...resolved }
        : null;
    }
    if (!exactCurrentLocation && hasEnteredCurrentLocation) {
      const resolved = await geocodeTrackingLocation(shipment.currentLocation);
      exactCurrentLocation = resolved
        ? { ...shipment.currentLocation, ...resolved }
        : null;
    }
    if (routeMapInstance !== map) return;
    const originCoordinate = stopCoordinates[0];
    const destinationCoordinate = stopCoordinates[stopCoordinates.length - 1];
    let carPosition = isValidCoordinate(exactCurrentLocation)
      ? [Number(exactCurrentLocation.latitude), Number(exactCurrentLocation.longitude)]
      : isValidCoordinate(checkpointLocation)
        ? [Number(checkpointLocation.latitude), Number(checkpointLocation.longitude)]
        : originCoordinate;
    const currentCoordinate = isValidCoordinate(exactCurrentLocation)
      ? [Number(exactCurrentLocation.latitude), Number(exactCurrentLocation.longitude)]
      : carPosition;
    const routeStops = [originCoordinate];
    if (currentCoordinate &&
        (currentCoordinate[0] !== originCoordinate[0] || currentCoordinate[1] !== originCoordinate[1]) &&
        (currentCoordinate[0] !== destinationCoordinate[0] || currentCoordinate[1] !== destinationCoordinate[1])) {
      routeStops.push(currentCoordinate);
    }
    routeStops.push(destinationCoordinate);
    const coordinates = await routeCoordinates(routeStops, message);
    if (routeMapInstance !== map) return;
    const fallbackProgress = hasProgress
      ? progressPercent
      : Number.isFinite(inferredProgress) ? inferredProgress : 0;
    const split = !isValidCoordinate(exactCurrentLocation)
      ? splitRoute(coordinates, null, fallbackProgress)
      : splitRoute(coordinates, exactCurrentLocation, routeProgress);
    if (split.covered.length > 1) {
      L.polyline(split.covered, { color: '#dc2626', weight: 6, opacity: .96, lineCap: 'round', lineJoin: 'round' }).addTo(map);
    }
    if (split.remaining.length > 1) {
      L.polyline(split.remaining, { color: '#eab308', weight: 6, opacity: .98, lineCap: 'round', lineJoin: 'round' }).addTo(map);
    }
    L.circleMarker(stopCoordinates[0], { radius: 7, color: '#fff', weight: 2, fillColor: '#16a34a', fillOpacity: 1 })
      .bindTooltip(`Origin: ${shipment.origin.city}`).addTo(map);
    sortedEvents.filter(isValidCoordinate).forEach(event => {
      L.circleMarker([Number(event.latitude), Number(event.longitude)], {
        radius: 5, color: '#fff', weight: 2, fillColor: '#2563eb', fillOpacity: 1
      }).bindTooltip(`${event.location || 'Checkpoint'}${event.status ? ` · ${event.status}` : ''}`).addTo(map);
    });
    L.circleMarker(stopCoordinates[stopCoordinates.length - 1], { radius: 7, color: '#fff', weight: 2, fillColor: '#7c3aed', fillOpacity: 1 })
      .bindTooltip(`Destination: ${shipment.destination.city}`).addTo(map);
    const latestEvent = [...sortedEvents].reverse()[0] || null;
    const carBearing = carPosition && coordinates.length > 1
      ? routeBearing(coordinates, carPosition)
      : 0;
    const carIcon = L.divIcon({
      className: 'tracking-car-marker',
      html: `<span class="tracking-car-glow"></span><span class="tracking-car-symbol" aria-hidden="true" style="transform:rotate(${carBearing}deg)"><svg viewBox="0 0 24 24" focusable="false"><path d="m5 11 1.5-5h11L19 11l1.5 2v5h-2v-2H5.5v2h-2v-5L5 11Z"></path><path d="M6.5 11h11M7 14h.01M17 14h.01"></path></svg></span>`,
      iconSize: [42, 42],
      iconAnchor: [21, 21]
    });
    if (carPosition) {
      const popupAddress = escapeHTML(currentLocationLabel);
      const popupStatus = latestEvent
        ? `<br><strong>${escapeHTML(latestEvent.status || '')}</strong><br>${escapeHTML(latestEvent.description || '')}`
        : '';
      L.marker(carPosition, { icon: carIcon, keyboard: true, title: 'Current shipment position' })
        .bindTooltip(`Current shipment position: ${currentLocationLabel}`)
        .bindPopup(`<strong>Current location</strong><br>${popupAddress}${popupStatus}`)
        .addTo(map);
    }
    const routeBounds = carPosition
      ? L.latLngBounds([...coordinates, carPosition])
      : L.latLngBounds(coordinates);
    window.setTimeout(() => {
      map.invalidateSize({ pan: false });
      map.fitBounds(routeBounds.pad(.14), { maxZoom: 18, padding: [24, 24] });
    }, 0);
  })().catch(error => {
    if (routeMapInstance !== map) return;
    message.textContent = `Unable to load route geometry: ${error.message}`;
    map.fitBounds(L.latLngBounds(stopCoordinates).pad(.14), { maxZoom: 18, padding: [24, 24] });
  });
}

async function routeCoordinates(stops, message) {
  const routed = [];
  let usedFallback = false;
  for (let index = 0; index < stops.length - 1; index += 1) {
    const [startLat, startLng] = stops[index];
    const [endLat, endLng] = stops[index + 1];
    let leg = null;
    try {
      const coordinates = `${startLng},${startLat};${endLng},${endLat}`;
      const response = await fetch(`https://router.project-osrm.org/route/v1/driving/${coordinates}?overview=full&geometries=geojson&steps=false`);
      if (response.ok) {
        const data = await response.json();
        if (data.code === 'Ok' && data.routes?.[0]?.geometry?.coordinates?.length > 1) {
          leg = data.routes[0].geometry.coordinates.map(([longitude, latitude]) => [latitude, longitude]);
        }
      }
    } catch (error) {
      usedFallback = true;
      message.textContent = `Road routing is unavailable for part of this route; showing a curved fallback. (${error.message})`;
    }
    if (!leg) {
      usedFallback = true;
      leg = curvedFallback(stops[index], stops[index + 1]);
    }
    routed.push(...(routed.length ? leg.slice(1) : leg));
  }
  if (usedFallback && !message.textContent) {
    message.textContent = 'A curved route is shown for any legs without mapped road coverage.';
  }
  return routed;
}

function routeBearing(coordinates, position) {
  let nearestIndex = 0;
  let nearestDistance = Infinity;
  coordinates.forEach((point, index) => {
    if (index === coordinates.length - 1) return;
    const distance = L.latLng(position).distanceTo(L.latLng(point));
    if (distance < nearestDistance) {
      nearestDistance = distance;
      nearestIndex = index;
    }
  });
  const start = coordinates[Math.min(nearestIndex, coordinates.length - 2)];
  const end = coordinates[Math.min(nearestIndex + 1, coordinates.length - 1)];
  const latitude1 = start[0] * Math.PI / 180;
  const latitude2 = end[0] * Math.PI / 180;
  const longitudeDelta = (end[1] - start[1]) * Math.PI / 180;
  const y = Math.sin(longitudeDelta) * Math.cos(latitude2);
  const x = Math.cos(latitude1) * Math.sin(latitude2) -
    Math.sin(latitude1) * Math.cos(latitude2) * Math.cos(longitudeDelta);
  return (Math.atan2(y, x) * 180 / Math.PI + 90);
}

function curvedFallback(start, end) {
  const toVector = ([latitude, longitude]) => {
    const lat = latitude * Math.PI / 180;
    const lng = longitude * Math.PI / 180;
    return [Math.cos(lat) * Math.cos(lng), Math.cos(lat) * Math.sin(lng), Math.sin(lat)];
  };
  const fromVector = ([x, y, z]) => {
    const length = Math.hypot(x, y, z);
    return [Math.asin(z / length) * 180 / Math.PI, Math.atan2(y, x) * 180 / Math.PI];
  };
  const first = toVector(start);
  const second = toVector(end);
  const angle = Math.acos(Math.max(-1, Math.min(1, first.reduce((sum, value, index) => sum + value * second[index], 0))));
  const interpolate = (from, to, amount) => {
    const segmentAngle = Math.acos(Math.max(-1, Math.min(1, from.reduce((sum, value, axis) => sum + value * to[axis], 0))));
    if (segmentAngle < 1e-6) return fromVector(from.map((value, axis) => value + (to[axis] - value) * amount));
    const scaleFrom = Math.sin((1 - amount) * segmentAngle) / Math.sin(segmentAngle);
    const scaleTo = Math.sin(amount * segmentAngle) / Math.sin(segmentAngle);
    return fromVector(from.map((value, axis) => value * scaleFrom + to[axis] * scaleTo));
  };
  if (angle > Math.PI - 1e-6) {
    const axis = Math.abs(first[0]) < .9 ? [1, 0, 0] : [0, 1, 0];
    const middle = fromVector([
      first[1] * axis[2] - first[2] * axis[1],
      first[2] * axis[0] - first[0] * axis[2],
      first[0] * axis[1] - first[1] * axis[0]
    ]);
    return Array.from({ length: 41 }, (_, index) => {
      const amount = index / 40;
      return amount <= .5
        ? interpolate(first, middle, amount * 2)
        : interpolate(middle, second, (amount - .5) * 2);
    });
  }
  return Array.from({ length: 41 }, (_, index) => interpolate(first, second, index / 40));
}

function splitRoute(coordinates, currentLocation, progressPercent) {
  const lengths = [0];
  for (let index = 1; index < coordinates.length; index += 1) {
    lengths.push(lengths[index - 1] + L.latLng(coordinates[index - 1]).distanceTo(L.latLng(coordinates[index])));
  }
  const total = lengths[lengths.length - 1] || 1;
  let splitDistance = total * ((progressPercent ?? 0) / 100);
  if (isValidCoordinate(currentLocation)) {
    const target = [Number(currentLocation.latitude), Number(currentLocation.longitude)];
    let nearestDistance = Infinity;
    coordinates.forEach((point, index) => {
      if (index === coordinates.length - 1) return;
      const next = coordinates[index + 1];
      const meanLat = (point[0] + next[0]) / 2 * Math.PI / 180;
      const start = [point[1] * Math.cos(meanLat), point[0]];
      const end = [next[1] * Math.cos(meanLat), next[0]];
      const aim = [target[1] * Math.cos(meanLat), target[0]];
      const dx = end[0] - start[0];
      const dy = end[1] - start[1];
      const fraction = Math.max(0, Math.min(1, ((aim[0] - start[0]) * dx + (aim[1] - start[1]) * dy) / (dx * dx + dy * dy || 1)));
      const pointOnLine = [start[0] + fraction * dx, start[1] + fraction * dy];
      const distance = Math.hypot(aim[0] - pointOnLine[0], aim[1] - pointOnLine[1]);
      if (distance < nearestDistance) {
        nearestDistance = distance;
        splitDistance = lengths[index] + fraction * (lengths[index + 1] - lengths[index]);
      }
    });
  }
  splitDistance = Math.max(0, Math.min(total, splitDistance));
  let segment = lengths.findIndex(length => length >= splitDistance);
  if (segment < 1) segment = 1;
  const segmentStart = coordinates[segment - 1];
  const segmentEnd = coordinates[segment];
  const segmentLength = lengths[segment] - lengths[segment - 1] || 1;
  const fraction = (splitDistance - lengths[segment - 1]) / segmentLength;
  const current = [
    segmentStart[0] + (segmentEnd[0] - segmentStart[0]) * fraction,
    segmentStart[1] + (segmentEnd[1] - segmentStart[1]) * fraction
  ];
  return {
    current,
    covered: [...coordinates.slice(0, segment), current],
    remaining: [current, ...coordinates.slice(segment)]
  };
}

function scheduleShipmentRefresh(trackingNumber) {
  clearTimeout(shipmentRefreshTimer);
  shipmentRefreshTimer = setTimeout(async () => {
    try {
      const response = await fetch(`/api/track/${encodeURIComponent(trackingNumber)}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || 'Shipment refresh failed.');
      if (activeTrackingNumber === trackingNumber && data.updatedAt !== activeShipmentUpdatedAt) {
        const events = [...(data.checkpoints || [])].sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
        const previousMap = document.querySelector('.route-map-card');
        if (previousMap) {
          if (routeMapInstance) routeMapInstance.remove();
          routeMapInstance = null;
          previousMap.outerHTML = renderRouteMap(data, events, [...events].reverse().find(isValidCoordinate));
          activeShipmentUpdatedAt = data.updatedAt || null;
          initializeRouteMap(data, events);
          renderIcons();
        }
      }
    } catch (error) {
      const message = document.querySelector('.map-route-message');
      if (message && activeTrackingNumber === trackingNumber) {
        message.textContent = `Shipment refresh failed: ${error.message}`;
      }
    } finally {
      if (activeTrackingNumber === trackingNumber) scheduleShipmentRefresh(trackingNumber);
    }
  }, 15000);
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

function enableHomepageReveals() {
  if (!('IntersectionObserver' in window) || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const revealTargets = document.querySelectorAll([
    '.hero-content', '.hero-caption', '.tracking-intro', '.tracking-card', '.metric',
    '.network-gallery', '.network-copy', '.section-heading', '.service-card',
    '.journey-heading', '.journey-steps article', '.journey-note', '.promise-art',
    '.promise-copy', '.faq-intro', '.faq-list details', '.closing-cta > *'
  ].join(','));
  const observer = new IntersectionObserver(entries => {
    entries.forEach(entry => {
      entry.target.classList.toggle('is-visible', entry.isIntersecting);
    });
  }, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
  revealTargets.forEach(target => {
    target.classList.add('scroll-reveal');
    observer.observe(target);
  });
}

enableHomepageReveals();

const requestedTrackingNumber = window.location.pathname.match(/^\/track\/([^/]+)\/?$/i)?.[1] ||
  new URLSearchParams(window.location.search).get('trackingNumber') ||
  new URLSearchParams(window.location.search).get('trackingId');
if (requestedTrackingNumber && trackingForm) {
  trackingForm.elements.trackingNumber.value = decodeURIComponent(requestedTrackingNumber);
  trackingForm.requestSubmit();
}
