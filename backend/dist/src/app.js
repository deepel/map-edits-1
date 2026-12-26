"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.buildApp = buildApp;
const fastify_1 = __importDefault(require("fastify"));
const cors_1 = __importDefault(require("@fastify/cors"));
async function buildApp() {
    const app = (0, fastify_1.default)({ logger: false });
    await app.register(cors_1.default, {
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
