const mongoose = require('mongoose');

const liveConfirmationSchema = new mongoose.Schema(
  {
    shipment: { type: mongoose.Schema.Types.ObjectId, ref: 'Shipment', required: true, unique: true },
    trackingNumber: { type: String, required: true, uppercase: true, trim: true },
    deliveredAt: { type: Date, required: true },
    location: { type: String, required: true, trim: true, maxlength: 160 },
    description: { type: String, required: true, trim: true, maxlength: 500 }
  },
  { timestamps: true }
);

module.exports = mongoose.models.LiveConfirmation ||
  mongoose.model('LiveConfirmation', liveConfirmationSchema);
