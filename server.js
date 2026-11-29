const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const express = require('express');
const cookieParser = require('cookie-parser');
const cors = require('cors');
const connectDatabase = require('./config/db');
const api = require('./routes/api');

const app = express();
const port = Number(process.env.PORT || 3000);

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(cors({
  origin: process.env.APP_ORIGIN || false,
  credentials: true
}));
app.use(express.json({ limit: '100kb' }));
app.use(cookieParser());
app.use(express.static(path.join(__dirname, 'public')));

app.get('/admin', (req, res) => res.sendFile(path.join(__dirname, 'public', 'admin.html')));
app.get(['/track', '/track/:trackingId'], (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
app.use('/api', async (req, res, next) => {
  try {
    await connectDatabase();
    return next();
  } catch (error) {
    return next(error);
  }
});
app.use('/api', api);

app.use((req, res) => {
  res.status(404).json({ message: 'The requested page or API endpoint was not found.' });
});

app.use((error, req, res, next) => {
  console.error(error);
  if (res.headersSent) {
    return next(error);
  }
  if (error.name === 'ValidationError' || error.name === 'CastError') {
    return res.status(400).json({ message: error.message });
  }
  return res.status(500).json({ message: 'An unexpected server error occurred.' });
});

async function start() {
  if (!process.env.SESSION_SECRET) {
    throw new Error('SESSION_SECRET must be set in the environment.');
  }
  return app.listen(port, () => {
    console.log(`Navis Logistics is listening at http://localhost:${port}`);
  });
}

if (require.main === module && !process.env.VERCEL) {
  start().catch(error => {
    console.error('Unable to start Navis Logistics:', error.message);
    process.exitCode = 1;
  });
}

module.exports = app;
