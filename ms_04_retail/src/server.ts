import express, { ErrorRequestHandler } from 'express';
import path from 'path';
import apiRoutes from './routes';

const app = express();

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Serve static frontend
app.use(express.static(path.join(__dirname, '../public')));

app.get('/api/health', (req, res) => {
  res.json({ ok: true, service: 'ms-04-retail', time: new Date().toISOString() });
});

app.get('/api/retail/health', (req, res) => {
  res.json({ ok: true, service: 'ms-04-retail', time: new Date().toISOString() });
});

app.use('/api/retail', apiRoutes);
app.use('/api', apiRoutes);

// Friendly root
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, '../public/login.html'));
});

// Central error handler
const errorHandler: ErrorRequestHandler = (err: Error & { status?: number; details?: unknown }, req, res, next) => {
  const status = err.status || 500;
  if (status >= 500) {
    console.error(err);
  }
  res.status(status).json({
    message: status >= 500 ? 'Terjadi kesalahan pada server retail' : err.message,
    ...(err.details ? { details: err.details } : {})
  });
};
app.use(errorHandler);

const PORT = Number(process.env.PORT || 8083);
const BIND_HOST = process.env.BIND_HOST || '127.0.0.1';
app.listen(PORT, BIND_HOST, () => {
  console.log(`✅ ms-04-retail berjalan di http://${BIND_HOST}:${PORT}`);
});
