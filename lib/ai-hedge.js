/**
 * Smart Hedged Parallel AI Execution Utility
 * Keeps primary model (gemini-3.8-flash) first with zero extra cost when fast,
 * and launches fast backup (gemini-3.5-flash-lite) in parallel if primary exceeds
 * `hedgeDelayMs`, returning whichever valid response arrives first and aborting the other.
 */

const RETRYABLE_STATUSES = new Set([404, 408, 429, 500, 502, 503, 504]);

export function isRetryableAiError(err) {
  return Boolean(
    err && (
      RETRYABLE_STATUSES.has(Number(err.status)) ||
      err.code === 'TIMEOUT' ||
      err.name === 'AbortError'
    )
  );
}

export async function fetchWithAbort(
  url,
  options,
  timeoutMs,
  externalSignal = null,
  timeoutMsg = 'انتهت مهلة الذكاء الاصطناعي — حاول مجددًا'
) {
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ctrl.abort();
  }, Math.max(1500, Number(timeoutMs) || 18000));

  const onExternalAbort = () => ctrl.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timer);
      const ae = new Error('Cancelled');
      ae.status = 499;
      ae.code = 'CANCELLED';
      throw ae;
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    return await fetch(url, { ...options, signal: ctrl.signal });
  } catch (err) {
    if (ctrl.signal.aborted) {
      if (externalSignal?.aborted && !timedOut) {
        const ae = new Error('Cancelled');
        ae.status = 499;
        ae.code = 'CANCELLED';
        throw ae;
      }
      const te = new Error(timeoutMsg);
      te.status = 504;
      te.code = 'TIMEOUT';
      throw te;
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
  }
}

export async function runHedgedModels({
  models,
  hedgeDelayMs = 6500,
  deadlineMs = 40000,
  primaryTimeoutMs = 20000,
  hedgeTimeoutMs = 16000,
  runModel
}) {
  const uniqueModels = Array.from(new Set((models || []).filter(Boolean)));
  if (!uniqueModels.length) {
    throw Object.assign(new Error('No AI models configured'), { status: 503 });
  }

  const deadline = Date.now() + Math.max(4000, Number(deadlineMs) || 40000);
  const startModel = (model, capMs) => {
    const ctrl = new AbortController();
    const rem = Math.max(2000, Math.min(capMs, deadline - Date.now()));
    const promise = Promise.resolve().then(() => runModel(model, rem, ctrl.signal));
    promise.catch(() => {});
    return { model, ctrl, promise };
  };

  if (uniqueModels.length === 1) {
    const a0 = startModel(uniqueModels[0], primaryTimeoutMs);
    const value = await a0.promise;
    return { value, model: a0.model };
  }

  const a0 = startModel(uniqueModels[0], primaryTimeoutMs);
  let a1 = null;

  const firstRace = await new Promise((resolve) => {
    let settled = false;
    let err0 = null;
    let err1 = null;
    let finished0 = false;
    let finished1 = false;
    let hedgeTimer = null;

    const finish = (outcome) => {
      if (settled) return;
      settled = true;
      if (hedgeTimer) clearTimeout(hedgeTimer);
      resolve(outcome);
    };

    const launchHedge = () => {
      if (settled || a1) return;
      if (deadline - Date.now() < 2000) {
        if (finished0) finish({ ok: false, err: err0 });
        return;
      }
      a1 = startModel(uniqueModels[1], hedgeTimeoutMs);
      a1.promise.then(
        (value) => {
          a0.ctrl.abort();
          finish({ ok: true, value, model: a1.model });
        },
        (err) => {
          finished1 = true;
          err1 = err;
          if (finished0) {
            finish({ ok: false, err: err1 || err0 });
          }
        }
      );
    };

    hedgeTimer = setTimeout(launchHedge, Math.max(10, Number(hedgeDelayMs) || 6500));

    a0.promise.then(
      (value) => {
        if (a1) a1.ctrl.abort();
        finish({ ok: true, value, model: a0.model });
      },
      (err) => {
        finished0 = true;
        err0 = err;
        if (!isRetryableAiError(err)) {
          if (a1) a1.ctrl.abort();
          finish({ ok: false, err });
          return;
        }
        if (hedgeTimer) {
          clearTimeout(hedgeTimer);
          hedgeTimer = null;
        }
        if (!a1) {
          launchHedge();
        } else if (finished1) {
          finish({ ok: false, err: err1 || err0 });
        }
      }
    );
  });

  if (firstRace.ok) {
    return { value: firstRace.value, model: firstRace.model };
  }

  let lastErr = firstRace.err;
  if (!isRetryableAiError(lastErr)) throw lastErr;

  for (let i = 2; i < uniqueModels.length; i++) {
    const remaining = deadline - Date.now();
    if (remaining < 2500) break;
    const backup = startModel(uniqueModels[i], Math.min(hedgeTimeoutMs, remaining));
    try {
      const value = await backup.promise;
      return { value, model: backup.model };
    } catch (err) {
      lastErr = err;
      if (!isRetryableAiError(err)) throw err;
    }
  }

  throw lastErr || Object.assign(new Error('الخدمة مزدحمة مؤقتًا، حاول مجددًا.'), { status: 503 });
}
