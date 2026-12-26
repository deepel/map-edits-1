"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const app_1 = require("./app");
const config_1 = require("./config");
const logger_1 = require("./logger");
async function main() {
    const app = await (0, app_1.buildApp)();
    try {
        await app.listen({ port: config_1.config.port, host: '0.0.0.0' });
        logger_1.logger.info('editor.server.started', { port: config_1.config.port, env: config_1.config.nodeEnv });
    }
    catch (err) {
        logger_1.logger.error('editor.server.failed', { message: err.message });
        process.exit(1);
    }
}
main();
