"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.logger = void 0;
exports.logger = {
    info: (event, data) => console.log(JSON.stringify({ level: 'info', event, data, ts: new Date().toISOString() })),
    warn: (event, data) => console.warn(JSON.stringify({ level: 'warn', event, data, ts: new Date().toISOString() })),
    error: (event, data) => console.error(JSON.stringify({ level: 'error', event, data, ts: new Date().toISOString() }))
};
