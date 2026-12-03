import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleApiRequest } from './src/server/geminiApi.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '10mb' }));

  const delegateApi = async (req: Request, res: Response) => {
    const result = await handleApiRequest(
      req.path,
      req.method,
      req.body,
      process.env.GEMINI_API_KEY,
    );
    if (!result) {
      res.status(404).json({ error: 'API route not found.' });
      return;
    }
    res.status(result.status).json(result.body);
  };

  // Health check
  app.get('/api/health', delegateApi);

  // Stage 2 & Stage 3 Gemini routes
  app.post('/api/gemini/map-chunk', delegateApi);
  app.post('/api/gemini/reduce-profile', delegateApi);
  app.post('/api/gemini/transfer', delegateApi);
  app.post('/api/gemini/critique', delegateApi);
  app.post('/api/gemini/refine', delegateApi);

  // Frontend serving: Vite dev middleware in development, static dist in production
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      const indexPath = path.join(distDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        res.sendFile(indexPath);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`MoWen server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start MoWen server:', err);
  process.exit(1);
});
