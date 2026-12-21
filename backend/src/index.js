import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { config } from './config.js';
import { query } from './db.js';
import jwksRoutes from './routes/jwks.js';
import authRoutes from './routes/auth.js';
import adminRoutes from './routes/admin.js';
import orgAdminRoutes from './routes/orgAdmin.js';

const app = express();

app.set('trust proxy', 1);
app.use(helmet({ crossOriginResourcePolicy: false }));
app.use(cookieParser());
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));

const allowedOrigins = new Set([
  config.frontendUrl,
  'http://localhost:5173',
  'http://127.0.0.1:5173'
]);

app.use(
  cors({
    origin(origin, cb) {
      if (!origin || allowedOrigins.has(origin)) {
        return cb(null, true);
      }
      return cb(new Error(`CORS blocked for origin: ${origin}`));
    },
    credentials: true
  })
);

app.get('/api/health', async (_req, res) => {
  try {
    await query('SELECT 1');
    return res.json({ ok: true, service: 'AayamSSO', env: config.nodeEnv });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
});

app.use('/', jwksRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/org-admin', orgAdminRoutes);

app.use((err, _req, res, _next) => {
  const status = err.status || 500;
  if (status >= 500) {
    console.error('[AayamSSO Error]', err);
  }
  res.status(status).json({
    error: err.message || 'Internal server error'
  });
});

app.listen(config.port, () => {
  console.log(`[AayamSSO] Backend listening on port ${config.port}`);
  console.log(`[AayamSSO] JWKS endpoint: ${config.publicBackendUrl}/.well-known/jwks.json`);
});
