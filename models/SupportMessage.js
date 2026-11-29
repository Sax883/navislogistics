const mongoose = require('mongoose');

const supportMessageSchema = new mongoose.Schema(
  {
    shipment: { type: mongoose.Schema.Types.ObjectId, ref: 'Shipment', required: true, index: true },
    trackingNumber: { type: String, required: true, uppercase: true, trim: true, index: true },
    role: { type: String, enum: ['client', 'admin'], required: true },
    senderName: { type: String, required: true, trim: true, maxlength: 120 },
    message: { type: String, required: true, trim: true, maxlength: 2000 },
    readByAdmin: { type: Boolean, default: false }
  },
  { timestamps: true }
);

supportMessageSchema.index({ trackingNumber: 1, createdAt: 1 });
supportMessageSchema.index({ role: 1, readByAdmin: 1, createdAt: -1 });

module.exports = mongoose.models.SupportMessage ||
  mongoose.model('SupportMessage', supportMessageSchema);
