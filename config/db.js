const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const Admin = require('../models/Admin');
const LiveConfirmation = require('../models/LiveConfirmation');
const Shipment = require('../models/Shipment');
const SupportMessage = require('../models/SupportMessage');

const SAMPLE_TRACKING_NUMBER = 'NVS-904210-PRO';

async function seedInitialData() {
  const email = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const passwordHash = process.env.ADMIN_PASSWORD_HASH ||
    (process.env.ADMIN_PASSWORD ? await bcrypt.hash(process.env.ADMIN_PASSWORD, 12) : '');

  if (email && passwordHash) {
    try {
      await Admin.updateOne(
        { email },
        {
          $setOnInsert: {
            email,
            passwordHash,
            role: 'admin',
            adminId: crypto.randomBytes(12).toString('hex'),
            refCode: `NAVIS-${crypto.randomBytes(8).toString('hex').toUpperCase()}`
          }
        },
        { upsert: true }
      );
    } catch (error) {
      if (error.code !== 11000) throw error;
      if (!await Admin.exists({ email })) throw error;
    }
  }

  try {
    await Shipment.updateOne(
      { trackingNumber: SAMPLE_TRACKING_NUMBER },
      {
        $setOnInsert: {
          trackingNumber: SAMPLE_TRACKING_NUMBER,
          reference: 'NAVIS-SAMPLE',
          senderName: 'Navis Logistics',
          recipientName: 'Sample Recipient',
          origin: {
            city: 'Shanghai',
            country: 'China',
            code: 'SHA',
            address: 'Shanghai International Port',
            latitude: 31.2304,
            longitude: 121.4737
          },
          destination: {
            city: 'Rotterdam',
            country: 'Netherlands',
            code: 'RTM',
            address: 'Port of Rotterdam',
            latitude: 51.9244,
            longitude: 4.4777
          },
          service: 'Global ocean freight',
          weight: 840,
          pieces: 1,
          status: 'In transit',
          estimatedDelivery: new Date(Date.now() + 8 * 24 * 60 * 60 * 1000),
          notes: 'Demonstration shipment. Milestones are manually managed.',
          checkpoints: [{
            location: 'Shanghai, China',
            description: 'Shipment received and prepared for international transit.',
            status: 'Label created',
            timestamp: new Date(),
            latitude: 31.2304,
            longitude: 121.4737
          }]
        }
      },
      { upsert: true }
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
    if (!await Shipment.exists({ trackingNumber: SAMPLE_TRACKING_NUMBER })) throw error;
  }
}

async function connectDB() {
  const uri = process.env.MONGO_URI;
  if (!uri) {
    throw new Error('MONGO_URI is required to connect to MongoDB.');
  }

  mongoose.set('strictQuery', true);
  if (!globalThis.__navisMongoose) {
    const connectionPromise = (mongoose.connection.readyState === 1
      ? Promise.resolve(mongoose.connection)
      : mongoose.connect(uri, {
          serverSelectionTimeoutMS: 10000,
          maxPoolSize: 10
        })).then(async () => {
      await Promise.all([Admin.init(), Shipment.init(), LiveConfirmation.init(), SupportMessage.init()]);
      await seedInitialData();
      console.log('MongoDB connected.');
      return mongoose.connection;
    });

    const cachedPromise = connectionPromise.catch(error => {
      if (globalThis.__navisMongoose === cachedPromise) {
        globalThis.__navisMongoose = undefined;
      }
      throw error;
    });
    globalThis.__navisMongoose = cachedPromise;
  }

  return globalThis.__navisMongoose;
}

module.exports = connectDB;
