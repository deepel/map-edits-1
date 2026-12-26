import { importDxfText, importGeoJsonSteps, type ImportProgress } from './io';

type Req =
  | { type: 'geojson'; buffer: ArrayBuffer; filename: string; projectCrs: string; chunkSize?: number }
  | { type: 'dxf'; text: string; filename: string; projectCrs: string; sourceCrs: string }
  | { type: 'cancel' };

let cancelled = false;

const yieldToLoop = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

self.onmessage = async (ev: MessageEvent<Req>) => {
  const msg = ev.data;
  if (msg.type === 'cancel') { cancelled = true; return; }
  cancelled = false;
  const crsRef = { value: msg.projectCrs };
  const started = performance.now();
  try {
    if (msg.type === 'geojson') {
      const text = new TextDecoder('utf-8').decode(msg.buffer);
      self.postMessage({ type: 'progress', phase: 'parse', done: 0, total: 100, entityCount: 0, skipped: 0 });
      await yieldToLoop();
      if (cancelled) { self.postMessage({ type: 'cancelled' }); return; }
      const gen = importGeoJsonSteps(text, msg.filename, crsRef, msg.chunkSize || 1500);
      let step = gen.next();
      while (!step.done) {
        if (cancelled) { self.postMessage({ type: 'cancelled' }); return; }
        const p: ImportProgress = step.value;
        self.postMessage({ type: 'progress', phase: 'normalize', ...p });
        await yieldToLoop();
        step = gen.next();
      }
      self.postMessage({ type: 'done', result: step.value, projectCrs: crsRef.value, elapsedMs: performance.now() - started });
      return;
    }
    if (msg.type === 'dxf') {
      self.postMessage({ type: 'progress', phase: 'parse', done: 0, total: 100, entityCount: 0, skipped: 0 });
      await yieldToLoop();
      if (cancelled) { self.postMessage({ type: 'cancelled' }); return; }
      const result = importDxfText(msg.text, msg.filename, crsRef, msg.sourceCrs);
      self.postMessage({ type: 'done', result, projectCrs: crsRef.value, elapsedMs: performance.now() - started });
    }
  } catch (err: any) {
    if (!cancelled) self.postMessage({ type: 'error', message: String(err?.message || err) });
  }
};
