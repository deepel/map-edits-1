export const logger = {
  info: (event: string, data?: unknown) => console.log(JSON.stringify({ level: 'info', event, data, ts: new Date().toISOString() })),
  warn: (event: string, data?: unknown) => console.warn(JSON.stringify({ level: 'warn', event, data, ts: new Date().toISOString() })),
  error: (event: string, data?: unknown) => console.error(JSON.stringify({ level: 'error', event, data, ts: new Date().toISOString() }))
};
