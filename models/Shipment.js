const mongoose = require('mongoose');

const shipmentStatuses = [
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
const legacyStatuses = ['Label created', 'In transit', 'At customs', 'Out for delivery', 'Delivered', 'Exception'];

const checkpointSchema = new mongoose.Schema(
  {
    location: { type: String, required: true, trim: true, maxlength: 160 },
    description: { type: String, required: true, trim: true, maxlength: 500 },
    latitude: { type: Number, min: -90, max: 90, default: null },
    longitude: { type: Number, min: -180, max: 180, default: null },
    status: {
      type: String,
      enum: [...shipmentStatuses, ...legacyStatuses],
      required: true
    },
    timestamp: { type: Date, required: true, default: Date.now }
  },
  { _id: true }
);

const placeSchema = new mongoose.Schema(
  {
    city: { type: String, required: true, trim: true, maxlength: 100 },
    country: { type: String, required: true, trim: true, maxlength: 100 },
    code: { type: String, trim: true, uppercase: true, maxlength: 8, default: '' },
    address: { type: String, trim: true, maxlength: 300, default: '' },
    latitude: { type: Number, min: -90, max: 90, default: null },
    longitude: { type: Number, min: -180, max: 180, default: null }
  },
  { _id: false }
);

const currentLocationSchema = new mongoose.Schema(
  {
    city: { type: String, trim: true, maxlength: 160, default: '' },
    country: { type: String, trim: true, maxlength: 100, default: '' },
    latitude: { type: Number, min: -90, max: 90, default: null },
    longitude: { type: Number, min: -180, max: 180, default: null }
  },
  { _id: false }
);

const shipmentSchema = new mongoose.Schema(
  {
    trackingNumber: {
      type: String,
      required: true,
      unique: true,
      uppercase: true,
      trim: true,
      maxlength: 40
    },
    reference: { type: String, trim: true, maxlength: 80, default: '' },
    senderName: { type: String, trim: true, maxlength: 120, default: '' },
    recipientName: { type: String, trim: true, maxlength: 120, default: '' },
    origin: { type: placeSchema, required: true },
    destination: { type: placeSchema, required: true },
    service: { type: String, trim: true, maxlength: 80, default: 'International priority' },
    weight: { type: Number, min: 0, default: 0 },
    pieces: { type: Number, min: 1, default: 1 },
    description: { type: String, trim: true, maxlength: 2000, default: '' },
    status: {
      type: String,
      enum: [...shipmentStatuses, ...legacyStatuses],
      default: 'Pending'
    },
    currentLocation: { type: currentLocationSchema, default: () => ({}) },
    progressPercent: { type: Number, min: 0, max: 100, default: null },
    estimatedDelivery: { type: Date, default: null },
    actualDelivery: { type: Date, default: null },
    notes: { type: String, trim: true, maxlength: 2000, default: '' },
    clientNotes: { type: String, trim: true, maxlength: 2000, default: '' },
    checkpoints: { type: [checkpointSchema], default: [] }
  },
  { timestamps: true }
);

shipmentSchema.index({ status: 1, updatedAt: -1 });
shipmentSchema.index({ 'origin.city': 'text', 'destination.city': 'text', recipientName: 'text', reference: 'text' });

module.exports = mongoose.model('Shipment', shipmentSchema);
