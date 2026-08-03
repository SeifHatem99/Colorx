function makeResponse({ ok = true, status = 200, url = 'https://example.test/exec', redirected = true, json = null, text = '' }) {
  const bodyText = text || JSON.stringify(json ?? {});
  return {
    ok,
    status,
    url,
    redirected,
    async text() {
      return bodyText;
    },
  };
}

async function requestJson(fetchImpl, url, options = {}, timeoutMs = 30000, stageName = 'request') {
  const controller = new AbortController();
  const startedAt = performance.now();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, { ...options, signal: controller.signal, redirect: 'follow', cache: 'no-store' });
    const text = await response.text();
    let payload;
    try {
      payload = JSON.parse(text);
    } catch {
      const error = new Error(`Invalid JSON response during ${stageName}`);
      error.code = 'INVALID_JSON';
      error.details = { status: response.status, url: response.url, bodyPreview: text.slice(0, 300) };
      throw error;
    }
    if (!payload.success) {
      const error = new Error(payload.message || `${stageName} failed`);
      error.code = payload.errorCode || 'API_ERROR';
      error.details = payload.details || {};
      error.status = response.status;
      throw error;
    }
    const meta = { stage: stageName, status: response.status, url: response.url, redirected: response.redirected, elapsedMs: Math.round(performance.now() - startedAt) };
    return { payload, meta };
  } catch (error) {
    if (error.name === 'AbortError') {
      const timeoutError = new Error(`${stageName} timed out after ${Math.round(timeoutMs / 1000)} seconds.`);
      timeoutError.code = 'TIMEOUT';
      timeoutError.details = { stage: stageName, timeoutMs };
      throw timeoutError;
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function runConnectionTestHarness(fetchImpl, config = {}) {
  const token = String(config.accessToken || '');
  const base = String(config.webAppUrl || 'https://script.google.com/macros/s/test/exec');
  const urlFor = (action) => {
    const url = new URL(base);
    url.searchParams.set('action', action);
    url.searchParams.set('token', token);
    return url.toString();
  };
  const health = await requestJson(fetchImpl, urlFor('health'), { method: 'GET', mode: 'cors' }, 30000, 'health');
  const workbookInfo = await requestJson(fetchImpl, urlFor('getWorkbookInfo'), { method: 'GET', mode: 'cors' }, 30000, 'getWorkbookInfo');
  const workbookValidation = await requestJson(fetchImpl, urlFor('validateWorkbookStructure'), { method: 'GET', mode: 'cors' }, 30000, 'validateWorkbookStructure');
  return { success: true, health, workbookInfo, workbookValidation };
}

export function createScenarioFetch(sequence) {
  let index = 0;
  return async function fetchImpl(url, options) {
    const scenario = sequence[index++] || sequence[sequence.length - 1];
    if (scenario.type === 'timeout') {
      return new Promise((_, reject) => {
        setTimeout(() => reject(Object.assign(new Error('Aborted'), { name: 'AbortError' })), scenario.delay || 10);
      });
    }
    if (scenario.type === 'network-error') {
      throw Object.assign(new Error('Failed to fetch'), { code: 'NETWORK_ERROR' });
    }
    if (scenario.type === 'invalid-json') {
      return makeResponse({ ...scenario, text: 'not-json' });
    }
    return makeResponse(scenario);
  };
}
