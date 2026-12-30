const express = require('express');
const https = require('https');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const Admin = require('../models/Admin');
const Shipment = require('../models/Shipment');
const LiveConfirmation = require('../models/LiveConfirmation');
const SupportMessage = require('../models/SupportMessage');
const ProofPhoto = require('../models/ProofPhoto');
const requireAdmin = require('../middleware/requireAdmin');

const router = express.Router();
const STATUSES = [
  'Pending',
  'Incomplete',
  'Order Confirmed',
  'Picked Up',
  'In Transit',
  'Arrived at Sorting Hub',
  'Departed Hub',
  'Customs Clearance',
  'Customs Hold',
  'On Hold',
  'Exception / Delay',
  'Out for Delivery',
  'Delivered / Completed',
  'Failed',
  'Returned to Sender',
  'Cancelled'
];
const LEGACY_STATUSES = ['Label created', 'In transit', 'At customs', 'Out for delivery', 'Delivered', 'Exception'];
const SHIPMENT_FIELDS = [
  'reference',
  'senderName',
  'recipientName',
  'origin',
  'destination',
  'service',
  'weight',
  'pieces',
  'description',
  'status',
  'currentLocation',
  'progressPercent',
  'estimatedDelivery',
  'actualDelivery',
  'notes',
  'clientNotes'
];
const MAX_PROOF_PHOTO_BYTES = 500 * 1024;

function cookieMaxAge(expiresIn) {
  const match = /^(\d+(?:\.\d+)?)(s|m|h|d|w)$/.exec(expiresIn);
  if (!match) return 7 * 24 * 60 * 60 * 1000;
  const unitMilliseconds = { s: 1000, m: 60000, h: 3600000, d: 86400000, w: 604800000 };
  return Number(match[1]) * unitMilliseconds[match[2]];
}

function createTrackingNumber() {
  const date = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  const suffix = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `NAV${date}${suffix}`;
}

function publicShipment(shipment, confirmation) {
  const data = shipment.toObject ? shipment.toObject() : shipment;
  return {
    trackingNumber: data.trackingNumber,
    senderName: data.senderName,
    recipientName: data.recipientName,
    origin: data.origin,
    destination: data.destination,
    service: data.service,
    weight: data.weight,
    pieces: data.pieces,
    description: data.description,
    clientNotes: data.clientNotes,
    status: data.status,
    currentLocation: data.currentLocation,
    progressPercent: data.progressPercent,
    estimatedDelivery: data.estimatedDelivery,
    actualDelivery: data.actualDelivery,
    checkpoints: data.checkpoints,
    updatedAt: data.updatedAt,
    deliveryConfirmation: confirmation
      ? { confirmed: true, deliveredAt: confirmation.deliveredAt }
      : null
  };
}

async function syncDeliveryConfirmation(shipment, checkpoint) {
  if (!isDeliveredStatus(shipment.status)) {
    await LiveConfirmation.deleteOne({ shipment: shipment._id });
    return;
  }

  const confirmation = {
    shipment: shipment._id,
    trackingNumber: shipment.trackingNumber,
    deliveredAt: shipment.actualDelivery || new Date(),
    location: checkpoint?.location || shipment.destination.city,
    description: checkpoint?.description || 'Delivery confirmed by operations.'
  };

  try {
    await LiveConfirmation.updateOne(
      { shipment: shipment._id },
      { $set: confirmation },
      { upsert: true }
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
    await LiveConfirmation.updateOne({ shipment: shipment._id }, { $set: confirmation });
  }
}

function isDeliveredStatus(status) {
  return status === 'Delivered / Completed' || status === 'Delivered';
}

router.post('/auth/login', async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const admin = await Admin.findOne({ email });
    if (!admin || !await bcrypt.compare(password, admin.passwordHash)) {
      return res.status(401).json({ message: 'Email or password is incorrect.' });
    }

    const expiresIn = process.env.JWT_EXPIRES_IN || '7d';
    const token = jwt.sign({ role: 'admin', email }, process.env.SESSION_SECRET, { expiresIn });

    res.cookie('navis_admin', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: cookieMaxAge(expiresIn)
    });
    return res.json({ email });
  } catch (error) {
    return next(error);
  }
});

router.post('/auth/logout', (req, res) => {
  res.clearCookie('navis_admin', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax'
  });
  res.json({ message: 'Signed out.' });
});

router.get('/auth/me', requireAdmin, (req, res) => {
  res.json({ email: req.admin.email });
});

router.get('/track/:trackingNumber', async (req, res, next) => {
  try {
    const trackingNumber = req.params.trackingNumber.trim().toUpperCase();
    const shipment = await Shipment.findOne({ trackingNumber });
    if (!shipment) {
      return res.status(404).json({ message: 'We could not find a shipment with that tracking number.' });
    }
    await resolveShipmentMapCoordinates(shipment);
    const [confirmation, proofPhotos] = await Promise.all([
      LiveConfirmation.findOne({ shipment: shipment._id }).lean(),
      proofPhotoMetadata(shipment._id)
    ]);
    return res.json({ ...publicShipment(shipment, confirmation), proofPhotos });
  } catch (error) {
    return next(error);
  }
});

router.get('/track/:trackingNumber/proof-photos/:photoId', async (req, res, next) => {
  try {
    const trackingNumber = req.params.trackingNumber.trim().toUpperCase();
    const shipment = await Shipment.findOne({ trackingNumber }).select('_id');
    if (!shipment) {
      return res.status(404).json({ message: 'We could not find a shipment with that tracking number.' });
    }
    const photo = await ProofPhoto.findOne({ _id: req.params.photoId, shipment: shipment._id });
    if (!photo) {
      return res.status(404).json({ message: 'Proof photo not found.' });
    }
    res.set({
      'Content-Type': 'image/jpeg',
      'Content-Disposition': `inline; filename="${photo.originalName}"`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'public, max-age=3600'
    });
    return res.send(photo.data);
  } catch (error) {
    return next(error);
  }
});

router.get('/track/:trackingNumber/support', async (req, res, next) => {
  try {
    const trackingNumber = req.params.trackingNumber.trim().toUpperCase();
    const shipment = await Shipment.findOne({ trackingNumber }).select('_id trackingNumber');
    if (!shipment) {
      return res.status(404).json({ message: 'We could not find a shipment with that tracking number.' });
    }

    const messages = await SupportMessage.find({ shipment: shipment._id })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
    return res.json({
      trackingNumber,
      messages: messages.reverse().map(publicSupportMessage)
    });
  } catch (error) {
    return next(error);
  }
});

router.post('/track/:trackingNumber/support', async (req, res, next) => {
  try {
    const trackingNumber = req.params.trackingNumber.trim().toUpperCase();
    const message = String(req.body.message || '').trim();
    const senderName = String(req.body.senderName || 'Client').trim().slice(0, 120) || 'Client';
    if (!message || message.length > 2000) {
      return res.status(400).json({ message: 'Enter a message of 1–2,000 characters.' });
    }

    const shipment = await Shipment.findOne({ trackingNumber }).select('_id trackingNumber');
    if (!shipment) {
      return res.status(404).json({ message: 'We could not find a shipment with that tracking number.' });
    }

    const savedMessage = await SupportMessage.create({
      shipment: shipment._id,
      trackingNumber,
      role: 'client',
      senderName,
      message
    });
    return res.status(201).json({ message: publicSupportMessage(savedMessage) });
  } catch (error) {
    return next(error);
  }
});

router.use('/admin', requireAdmin);

router.get('/admin/summary', async (req, res, next) => {
  try {
    const [total, grouped] = await Promise.all([
      Shipment.countDocuments(),
      Shipment.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }])
    ]);
    const byStatus = Object.fromEntries(grouped.map(item => [item._id, item.count]));
    res.json({
      total,
      inTransit: (byStatus['In Transit'] || 0) + (byStatus['In transit'] || 0),
      outForDelivery: (byStatus['Out for Delivery'] || 0) + (byStatus['Out for delivery'] || 0),
      delivered: (byStatus['Delivered / Completed'] || 0) + (byStatus.Delivered || 0),
      exceptions: (byStatus['Exception / Delay'] || 0) + (byStatus.Exception || 0)
    });
  } catch (error) {
    next(error);
  }
});

router.get('/admin/shipments', async (req, res, next) => {
  try {
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 50));
    const search = String(req.query.search || '').trim();
    const filter = search
      ? {
          $or: [
            { trackingNumber: new RegExp(escapeRegex(search), 'i') },
            { reference: new RegExp(escapeRegex(search), 'i') },
            { recipientName: new RegExp(escapeRegex(search), 'i') },
            { 'destination.city': new RegExp(escapeRegex(search), 'i') }
          ]
        }
      : {};

    const [shipments, total] = await Promise.all([
      Shipment.find(filter).sort({ updatedAt: -1 }).skip((page - 1) * limit).limit(limit),
      Shipment.countDocuments(filter)
    ]);
    res.json({ shipments, total, page, pages: Math.ceil(total / limit) });
  } catch (error) {
    next(error);
  }
});

router.get('/admin/support', async (req, res, next) => {
  try {
    const grouped = await SupportMessage.aggregate([
      { $sort: { createdAt: -1 } },
      {
        $group: {
          _id: '$trackingNumber',
          latestMessage: { $first: '$$ROOT' },
          unreadCount: {
            $sum: {
              $cond: [
                { $and: [{ $eq: ['$role', 'client'] }, { $eq: ['$readByAdmin', false] }] },
                1,
                0
              ]
            }
          }
        }
      },
      { $sort: { 'latestMessage.createdAt': -1 } },
      { $limit: 100 }
    ]);

    const trackingNumbers = grouped.map(thread => thread._id);
    const shipments = await Shipment.find({ trackingNumber: { $in: trackingNumbers } })
      .select('trackingNumber senderName recipientName destination')
      .lean();
    const shipmentsByTracking = new Map(shipments.map(shipment => [shipment.trackingNumber, shipment]));

    return res.json({
      threads: grouped.map(thread => ({
        trackingNumber: thread._id,
        unreadCount: thread.unreadCount,
        latestMessage: publicSupportMessage(thread.latestMessage),
        shipment: shipmentsByTracking.get(thread._id) || null
      }))
    });
  } catch (error) {
    return next(error);
  }
});

router.get('/admin/support/:trackingNumber', async (req, res, next) => {
  try {
    const trackingNumber = req.params.trackingNumber.trim().toUpperCase();
    const shipment = await Shipment.findOne({ trackingNumber }).lean();
    if (!shipment) {
      return res.status(404).json({ message: 'We could not find a shipment with that tracking number.' });
    }

    await SupportMessage.updateMany(
      { shipment: shipment._id, role: 'client', readByAdmin: false },
      { $set: { readByAdmin: true } }
    );
    const messages = await SupportMessage.find({ shipment: shipment._id })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
    return res.json({
      shipment: {
        trackingNumber: shipment.trackingNumber,
        senderName: shipment.senderName,
        recipientName: shipment.recipientName,
        origin: shipment.origin,
        destination: shipment.destination
      },
      messages: messages.reverse().map(publicSupportMessage)
    });
  } catch (error) {
    return next(error);
  }
});

router.post('/admin/support/:trackingNumber', async (req, res, next) => {
  try {
    const trackingNumber = req.params.trackingNumber.trim().toUpperCase();
    const message = String(req.body.message || '').trim();
    if (!message || message.length > 2000) {
      return res.status(400).json({ message: 'Enter a message of 1–2,000 characters.' });
    }
    const shipment = await Shipment.findOne({ trackingNumber }).select('_id trackingNumber');
    if (!shipment) {
      return res.status(404).json({ message: 'We could not find a shipment with that tracking number.' });
    }
    const savedMessage = await SupportMessage.create({
      shipment: shipment._id,
      trackingNumber,
      role: 'admin',
      senderName: 'Navis Support',
      message,
      readByAdmin: true
    });
    return res.status(201).json({ message: publicSupportMessage(savedMessage) });
  } catch (error) {
    return next(error);
  }
});

router.post('/admin/shipments', async (req, res, next) => {
  try {
    const payload = pick(req.body, SHIPMENT_FIELDS);
    payload.trackingNumber = String(req.body.trackingNumber || createTrackingNumber()).trim().toUpperCase();
    if (!payload.origin || !payload.destination) {
      return res.status(400).json({ message: 'Origin and destination are required.' });
    }
    payload.origin = await resolvePlaceCoordinates(payload.origin);
    payload.destination = await resolvePlaceCoordinates(payload.destination);
    if (payload.currentLocation) {
      payload.currentLocation = await resolvePlaceCoordinates(payload.currentLocation);
    }
    if (hasInvalidCoordinatePair(payload.origin) || hasInvalidCoordinatePair(payload.destination)) {
      return res.status(400).json({ message: 'Enter both map coordinates together, or leave both blank.' });
    }
    if (payload.status && ![...STATUSES, ...LEGACY_STATUSES].includes(payload.status)) {
      return res.status(400).json({ message: 'Select a valid shipment status.' });
    }
    if (isDeliveredStatus(payload.status) && !payload.actualDelivery) {
      payload.actualDelivery = new Date();
    } else if (payload.status && !isDeliveredStatus(payload.status)) {
      payload.actualDelivery = null;
    }
    if (payload.currentLocation && hasInvalidCoordinatePair(payload.currentLocation)) {
      return res.status(400).json({ message: 'Enter both current-location coordinates together, or leave both blank.' });
    }
    if (payload.progressPercent !== undefined &&
        (!Number.isFinite(Number(payload.progressPercent)) || Number(payload.progressPercent) < 0 || Number(payload.progressPercent) > 100)) {
      return res.status(400).json({ message: 'Route progress must be between 0 and 100.' });
    }

    const shipment = await Shipment.create(payload);
    await syncDeliveryConfirmation(shipment);
    return res.status(201).json({ shipment });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ message: 'That tracking number is already in use.' });
    }
    return next(error);
  }
});

router.get('/admin/shipments/:id', async (req, res, next) => {
  try {
    const shipment = await Shipment.findById(req.params.id).lean();
    if (!shipment) {
      return res.status(404).json({ message: 'Shipment not found.' });
    }
    const proofPhotos = await proofPhotoMetadata(shipment._id);
    res.json({ shipment: { ...shipment, proofPhotos } });
  } catch (error) {
    next(error);
  }
});

router.post('/admin/shipments/:id/proof-photos', express.raw({ type: 'image/jpeg', limit: MAX_PROOF_PHOTO_BYTES }), async (req, res, next) => {
  try {
    if (!Buffer.isBuffer(req.body) || req.body.length < 4 ||
        req.body.length > MAX_PROOF_PHOTO_BYTES ||
        req.body[0] !== 0xff || req.body[1] !== 0xd8 ||
        req.body[req.body.length - 2] !== 0xff || req.body[req.body.length - 1] !== 0xd9) {
      return res.status(400).json({ message: 'Upload a valid JPEG image no larger than 500 KB.' });
    }
    const shipment = await Shipment.findById(req.params.id).select('_id');
    if (!shipment) {
      return res.status(404).json({ message: 'Shipment not found.' });
    }
    const requestedName = String(req.get('X-File-Name') || 'package-proof.jpg');
    const originalName = requestedName.split(/[\\/]/).pop().replace(/[^\w.-]/g, '_').slice(0, 160) || 'package-proof.jpg';
    const photo = await ProofPhoto.create({
      shipment: shipment._id,
      originalName,
      data: req.body
    });
    return res.status(201).json({
      proofPhoto: { id: photo._id, originalName: photo.originalName, createdAt: photo.createdAt }
    });
  } catch (error) {
    return next(error);
  }
});

router.delete('/admin/shipments/:id/proof-photos/:photoId', async (req, res, next) => {
  try {
    const photo = await ProofPhoto.findOneAndDelete({
      _id: req.params.photoId,
      shipment: req.params.id
    });
    if (!photo) {
      return res.status(404).json({ message: 'Proof photo not found.' });
    }
    return res.json({ message: 'Proof photo deleted.' });
  } catch (error) {
    return next(error);
  }
});

router.patch('/admin/shipments/:id', async (req, res, next) => {
  try {
    const updates = pick(req.body, SHIPMENT_FIELDS);
    const existingShipment = await Shipment.findById(req.params.id);
    if (!existingShipment) {
      return res.status(404).json({ message: 'Shipment not found.' });
    }
    if (updates.origin) {
      updates.origin = await resolvePlaceCoordinates(updates.origin, existingShipment.origin?.toObject?.() || existingShipment.origin);
    }
    if (updates.destination) {
      updates.destination = await resolvePlaceCoordinates(updates.destination, existingShipment.destination?.toObject?.() || existingShipment.destination);
    }
    if (updates.currentLocation) {
      updates.currentLocation = await resolvePlaceCoordinates(
        updates.currentLocation,
        existingShipment.currentLocation?.toObject?.() || existingShipment.currentLocation
      );
    }
    if ((updates.origin && hasInvalidCoordinatePair(updates.origin)) ||
        (updates.destination && hasInvalidCoordinatePair(updates.destination)) ||
        (updates.currentLocation && hasInvalidCoordinatePair(updates.currentLocation))) {
      return res.status(400).json({ message: 'Enter both map coordinates together, or leave both blank.' });
    }
    if (updates.progressPercent !== undefined &&
        (!Number.isFinite(Number(updates.progressPercent)) || Number(updates.progressPercent) < 0 || Number(updates.progressPercent) > 100)) {
      return res.status(400).json({ message: 'Route progress must be between 0 and 100.' });
    }
    if (updates.status && ![...STATUSES, ...LEGACY_STATUSES].includes(updates.status)) {
      return res.status(400).json({ message: 'Select a valid shipment status.' });
    }
    if (isDeliveredStatus(updates.status) && !updates.actualDelivery) {
      updates.actualDelivery = new Date();
    } else if (updates.status && !isDeliveredStatus(updates.status)) {
      updates.actualDelivery = null;
    }
    const shipment = await Shipment.findByIdAndUpdate(req.params.id, updates, {
      new: true,
      runValidators: true
    });
    if (!shipment) {
      return res.status(404).json({ message: 'Shipment not found.' });
    }
    await syncDeliveryConfirmation(shipment);
    res.json({ shipment });
  } catch (error) {
    next(error);
  }
});

router.post('/admin/shipments/:id/checkpoints', async (req, res, next) => {
  try {
    const { location, description, status, timestamp } = req.body;
    if (!location || !description || ![...STATUSES, ...LEGACY_STATUSES].includes(status)) {
      return res.status(400).json({ message: 'Location, update details, and a valid status are required.' });
    }
    if (hasInvalidCoordinatePair(req.body)) {
      return res.status(400).json({ message: 'Enter both checkpoint coordinates together, or leave both blank.' });
    }
    const shipment = await Shipment.findById(req.params.id);
    if (!shipment) {
      return res.status(404).json({ message: 'Shipment not found.' });
    }
    const checkpointTime = timestamp ? new Date(timestamp) : new Date();
    if (Number.isNaN(checkpointTime.getTime())) {
      return res.status(400).json({ message: 'Enter a valid checkpoint date and time.' });
    }
    const checkpointCoordinates = await geocodeLocation({ city: location });
    shipment.checkpoints.push({
      location,
      description,
      status,
      timestamp: checkpointTime,
      latitude: checkpointCoordinates?.latitude ?? null,
      longitude: checkpointCoordinates?.longitude ?? null
    });
    const latestCheckpoint = shipment.checkpoints.reduce((latest, checkpoint) =>
      !latest || checkpoint.timestamp > latest.timestamp ? checkpoint : latest, null);
    if (latestCheckpoint && latestCheckpoint.location) {
      shipment.currentLocation = {
        city: latestCheckpoint.location,
        country: shipment.destination?.country || shipment.currentLocation?.country || '',
        latitude: latestCheckpoint.latitude,
        longitude: latestCheckpoint.longitude
      };
    }
    shipment.status = latestCheckpoint.status;
    shipment.actualDelivery = isDeliveredStatus(latestCheckpoint.status) ? latestCheckpoint.timestamp : null;
    await shipment.save();
    await syncDeliveryConfirmation(shipment, latestCheckpoint);
    res.status(201).json({ shipment });
  } catch (error) {
    next(error);
  }
});

router.delete('/admin/shipments/:id', async (req, res, next) => {
  try {
    const shipment = await Shipment.findByIdAndDelete(req.params.id);
    if (!shipment) {
      return res.status(404).json({ message: 'Shipment not found.' });
    }
    await LiveConfirmation.deleteOne({ shipment: shipment._id });
    await SupportMessage.deleteMany({ shipment: shipment._id });
    await ProofPhoto.deleteMany({ shipment: shipment._id });
    res.json({ message: 'Shipment deleted.' });
  } catch (error) {
    next(error);
  }
});

router.use((error, req, res, next) => {
  if (error.type === 'entity.too.large' && req.path.includes('/proof-photos')) {
    return res.status(413).json({ message: 'Proof photos must be no larger than 500 KB.' });
  }
  return next(error);
});

function pick(source, keys) {
  return keys.reduce((result, key) => {
    if (Object.prototype.hasOwnProperty.call(source, key)) {
      result[key] = source[key];
    }
    return result;
  }, {});
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function publicSupportMessage(message) {
  return {
    id: message._id,
    role: message.role,
    senderName: message.senderName,
    message: message.message,
    createdAt: message.createdAt
  };
}

async function proofPhotoMetadata(shipmentId) {
  const photos = await ProofPhoto.find({ shipment: shipmentId }).select('_id originalName createdAt').sort({ createdAt: 1 }).lean();
  return photos.map(photo => ({
    id: photo._id,
    originalName: photo.originalName,
    createdAt: photo.createdAt
  }));
}

function locationText(place) {
  if (!place) return '';
  return [place.address, place.city, place.country].filter(value => String(value || '').trim()).join(', ');
}

function normalizeCountryText(value) {
  let country = String(value || '').trim();
  country = country.replace(/\bUnited\s+States?\b/gi, 'United States');
  country = country.replace(/\bUnited\s+state\b/gi, 'United States');
  country = country.replace(/\bU\.?S\.?A\.?\b/gi, 'United States');
  country = country.replace(/\bU\.?S\.?\b/gi, 'United States');
  country = country.replace(/\bCanada\w*\b/gi, 'Canada');
  return country;
}

function normalizedPlaceText(place) {
  if (!place) return '';
  return [place.address, place.city, normalizeCountryText(place.country), place.code]
    .filter(value => String(value || '').trim())
    .join(', ');
}

function normalizedLocationKey(place) {
  return locationText(place).trim().toLowerCase().replace(/\s+/g, ' ');
}

function hasCompleteCoordinatePair(place) {
  if (!place) return false;
  const latitude = coordinateNumber(place.latitude);
  const longitude = coordinateNumber(place.longitude);
  return Number.isFinite(latitude) && latitude >= -90 && latitude <= 90 &&
    Number.isFinite(longitude) && longitude >= -180 && longitude <= 180;
}

async function geocodeLocation(place) {
  if (!place) return null;

  const address = String(place.address || '').trim();
  const city = String(place.city || '').trim();
  const country = normalizeCountryText(place.country);
  const code = String(place.code || '').trim();
  const queries = [];
  const addQuery = value => {
    const normalized = String(value || '').replace(/\s+/g, ' ').trim();
    if (normalized && !queries.includes(normalized)) queries.push(normalized);
  };

  addQuery([address, city, country].filter(Boolean).join(', '));
  addQuery(normalizedPlaceText(place));
  addQuery([city, country].filter(Boolean).join(', '));
  addQuery([code, city].filter(Boolean).join(', '));
  addQuery([code, country].filter(Boolean).join(', '));
  addQuery(city);

  for (const query of queries) {
    const resolved = await new Promise(resolve => {
      const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&addressdetails=1&q=${encodeURIComponent(query)}`;
      const request = https.get(url, {
        headers: {
          'Accept': 'application/json',
          'Accept-Language': 'en',
          'User-Agent': 'NavisLogistics/1.0 (shipment coordinate lookup)'
        },
        timeout: 8000
      }, response => {
        let body = '';
        response.setEncoding('utf8');
        response.on('data', chunk => { body += chunk; });
        response.on('end', () => {
          try {
            const results = JSON.parse(body);
            const match = Array.isArray(results) ? results[0] : null;
            const latitude = match ? Number(match.lat) : Number.NaN;
            const longitude = match ? Number(match.lon) : Number.NaN;
            resolve(Number.isFinite(latitude) && Number.isFinite(longitude)
              ? { latitude, longitude }
              : null);
          } catch (error) {
            resolve(null);
          }
        });
      });
      request.on('timeout', () => request.destroy());
      request.on('error', () => resolve(null));
    });
    if (resolved) return resolved;
  }
  return null;
}

async function resolveShipmentMapCoordinates(shipment) {
  let changed = false;

  if (!hasCompleteCoordinatePair(shipment.origin)) {
    const resolvedOrigin = await geocodeLocation(shipment.origin);
    if (resolvedOrigin) {
      shipment.origin.latitude = resolvedOrigin.latitude;
      shipment.origin.longitude = resolvedOrigin.longitude;
      changed = true;
    }
  }
  if (!hasCompleteCoordinatePair(shipment.destination)) {
    const resolvedDestination = await geocodeLocation(shipment.destination);
    if (resolvedDestination) {
      shipment.destination.latitude = resolvedDestination.latitude;
      shipment.destination.longitude = resolvedDestination.longitude;
      changed = true;
    }
  }

  const checkpoints = [...(shipment.checkpoints || [])].sort((a, b) =>
    new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  for (const checkpoint of checkpoints) {
    if (!hasCompleteCoordinatePair(checkpoint) && checkpoint.location) {
      const resolvedCheckpoint = await geocodeLocation({
        city: checkpoint.location,
        country: shipment.destination?.country || shipment.origin?.country || ''
      });
      if (resolvedCheckpoint) {
        checkpoint.latitude = resolvedCheckpoint.latitude;
        checkpoint.longitude = resolvedCheckpoint.longitude;
        changed = true;
      }
    }
  }

  const latestCheckpoint = checkpoints[0] || null;
  let currentPlace = null;
  if (latestCheckpoint?.location) {
    currentPlace = {
      city: latestCheckpoint.location,
      country: shipment.destination?.country || shipment.origin?.country || '',
      latitude: latestCheckpoint.latitude,
      longitude: latestCheckpoint.longitude
    };
  } else if (String(shipment.currentLocation?.city || '').trim() ||
             String(shipment.currentLocation?.country || '').trim()) {
    currentPlace = shipment.currentLocation.toObject
      ? shipment.currentLocation.toObject()
      : { ...shipment.currentLocation };
  } else if (shipment.status === 'Pending') {
    currentPlace = {
      city: shipment.origin.city,
      country: shipment.origin.country,
      latitude: shipment.origin.latitude,
      longitude: shipment.origin.longitude
    };
  }

  if (currentPlace && !hasCompleteCoordinatePair(currentPlace)) {
    const resolvedCurrent = await geocodeLocation(currentPlace);
    if (resolvedCurrent) {
      currentPlace.latitude = resolvedCurrent.latitude;
      currentPlace.longitude = resolvedCurrent.longitude;
    }
  }
  if (currentPlace) {
    const oldCurrent = shipment.currentLocation?.toObject
      ? shipment.currentLocation.toObject()
      : shipment.currentLocation || {};
    if (normalizedLocationKey(oldCurrent) !== normalizedLocationKey(currentPlace) ||
        !hasCompleteCoordinatePair(oldCurrent) && hasCompleteCoordinatePair(currentPlace)) {
      shipment.currentLocation = currentPlace;
      changed = true;
    } else if (hasCompleteCoordinatePair(currentPlace) &&
               (oldCurrent.latitude !== currentPlace.latitude || oldCurrent.longitude !== currentPlace.longitude)) {
      shipment.currentLocation.latitude = currentPlace.latitude;
      shipment.currentLocation.longitude = currentPlace.longitude;
      changed = true;
    }
  }

  if (changed) await shipment.save();
}

async function resolvePlaceCoordinates(place, previousPlace) {
  if (!place) return place;

  const merged = { ...previousPlace, ...place };
  const locationChanged = previousPlace
    ? normalizedLocationKey(place) !== normalizedLocationKey(previousPlace)
    : false;
  const incomingLatProvided = place.latitude !== null && place.latitude !== undefined && place.latitude !== '';
  const incomingLngProvided = place.longitude !== null && place.longitude !== undefined && place.longitude !== '';
  if (incomingLatProvided && incomingLngProvided) {
    const latitude = coordinateNumber(place.latitude);
    const longitude = coordinateNumber(place.longitude);
    if (Number.isFinite(latitude) && latitude >= -90 && latitude <= 90 &&
        Number.isFinite(longitude) && longitude >= -180 && longitude <= 180) {
      if (previousPlace && locationChanged && hasCompleteCoordinatePair(previousPlace)) {
        const previousLatitude = coordinateNumber(previousPlace.latitude);
        const previousLongitude = coordinateNumber(previousPlace.longitude);
        if (latitude === previousLatitude && longitude === previousLongitude) {
          const resolved = await geocodeLocation(merged);
          if (resolved) {
            place.latitude = resolved.latitude;
            place.longitude = resolved.longitude;
          }
          return place;
        }
      }
      place.latitude = latitude;
      place.longitude = longitude;
      return place;
    }
    return place;
  }
  if (!locationChanged && !incomingLatProvided && !incomingLngProvided && hasCompleteCoordinatePair(merged)) {
    return merged;
  }

  if (locationChanged) {
    place.latitude = null;
    place.longitude = null;
  }
  const resolved = await geocodeLocation(merged);
  if (resolved) {
    place.latitude = resolved.latitude;
    place.longitude = resolved.longitude;
  }
  return place;
}

function hasInvalidCoordinatePair(value) {
  const latitude = value.latitude;
  const longitude = value.longitude;
  const hasLatitude = latitude !== null && latitude !== undefined && latitude !== '';
  const hasLongitude = longitude !== null && longitude !== undefined && longitude !== '';
  if (hasLatitude !== hasLongitude) return true;
  if (!hasLatitude) return false;
  const numericLatitude = coordinateNumber(latitude);
  const numericLongitude = coordinateNumber(longitude);
  return !Number.isFinite(numericLatitude) || numericLatitude < -90 || numericLatitude > 90 ||
    !Number.isFinite(numericLongitude) || numericLongitude < -180 || numericLongitude > 180;
}

function coordinateNumber(value) {
  if (typeof value !== 'number' && typeof value !== 'string') return Number.NaN;
  if (typeof value === 'string' && value.trim() === '') return Number.NaN;
  return Number(value);
}

module.exports = router;
