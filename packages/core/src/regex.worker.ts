import { regexTask, type RegexJob } from './regex-task';
self.onmessage = (event: MessageEvent<RegexJob>) => {
  try { self.postMessage({ result: regexTask(event.data) }); }
  catch { self.postMessage({ error: 'INVALID_OR_LIMIT' }); }
};
