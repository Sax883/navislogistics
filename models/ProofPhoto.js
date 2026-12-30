const mongoose = require('mongoose');

const proofPhotoSchema = new mongoose.Schema(
  {
    shipment: { type: mongoose.Schema.Types.ObjectId, ref: 'Shipment', required: true, index: true },
    originalName: { type: String, trim: true, maxlength: 160, default: 'package-proof.jpg' },
    data: { type: Buffer, required: true }
  },
  { timestamps: true }
);

module.exports = mongoose.model('ProofPhoto', proofPhotoSchema);
