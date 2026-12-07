import 'dotenv/config';
import express from 'express';
import { ensureMysqlSchema } from './config/db.js';
import apiRoutes from './routes/api.js';

const PORT = Number(process.env.PORT || 5000);
const allowedOrigins = (process.env.CORS_ORIGIN || 'http://localhost:5173,http://127.0.0.1:5173,http://localhost:3000')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const app = express();

app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && allowedOrigins.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  }
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});

app.use(express.json({ limit: '1mb' }));
app.use('/api', apiRoutes);

ensureMysqlSchema()
  .catch((err) => {
    console.warn('Peringatan awal database MySQL (akan dicoba pulihkan otomatis saat permintaan masuk):', err instanceof Error ? err.message : err);
  })
  .finally(() => {
    app.listen(PORT, () => {
      console.log(`SafeRoute Backend REST API berjalan di http://localhost:${PORT}`);
    });
  });

