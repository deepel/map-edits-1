import Fastify from 'fastify';
import cors from '@fastify/cors';

export async function buildApp() {
  const app = Fastify({ logger: false });

  await app.register(cors, {
    origin: true,
    credentials: true
  });

  app.get('/api/health', async () => ({
    ok: true,
    service: 'map-editor-backend',
    mode: 'editor-owned',
    surveyWriteAccess: false
  }));

  // Placeholder routes for future editor-owned features:
  // - /api/editor/projects
  // - /api/editor/projects/:id/lock
  // - /api/editor/projects/:id/versions
  // - /api/editor/imports (metadata only; source files remain external)
  // These must NEVER write to the survey system.

  return app;
}
