const MODEL_NAME_RE = /^[a-zA-Z0-9._:/-]+$/;

export function validateHttpUrl(urlStr) {
  if (typeof urlStr !== 'string' || !urlStr.trim()) {
    return { ok: false, error: 'URL không được để trống.' };
  }
  let parsed;
  try {
    parsed = new URL(urlStr.trim());
  } catch {
    return { ok: false, error: 'URL không đúng định dạng.' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'Chỉ hỗ trợ giao thức http:// hoặc https://.' };
  }
  return { ok: true, url: parsed.toString().replace(/\/+$/, '') };
}

function buildAuthHeaders(apiKey) {
  const headers = { 'Content-Type': 'application/json' };
  if (typeof apiKey === 'string' && apiKey.trim()) {
    headers.Authorization = `Bearer ${apiKey.trim()}`;
  }
  return headers;
}

function normalizeOpenAiBaseUrl(baseUrl) {
  const clean = String(baseUrl || '').trim().replace(/\/+$/, '');
  return clean;
}

export async function checkOllama(host = 'http://127.0.0.1:11434') {
  const checked = validateHttpUrl(host);
  if (!checked.ok) {
    return { ok: false, host, models: [], error: checked.error };
  }
  const cleanHost = checked.url;
  try {
    const res = await fetch(`${cleanHost}/api/tags`, {
      method: 'GET',
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) {
      return {
        ok: false,
        host: cleanHost,
        models: [],
        error: `Ollama trả về mã lỗi HTTP ${res.status}.`,
      };
    }
    const data = await res.json();
    const models = Array.isArray(data?.models)
      ? data.models.map((m) => ({
          name: String(m.name || m.model || ''),
          sizeBytes: Number(m.size || 0),
          modifiedAt: m.modified_at || null,
          family: m.details?.family || '',
          parameterSize: m.details?.parameter_size || '',
        }))
      : [];
    return { ok: true, host: cleanHost, models, error: null };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      host: cleanHost,
      models: [],
      error: `Không kết nối được Ollama tại ${cleanHost} (${msg}). Hãy kiểm tra đã bật "ollama serve" chưa.`,
    };
  }
}

export async function pullOllamaModel(host, model) {
  const checked = validateHttpUrl(host);
  if (!checked.ok) {
    return { ok: false, error: checked.error };
  }
  const cleanModel = typeof model === 'string' ? model.trim() : '';
  if (!cleanModel || !MODEL_NAME_RE.test(cleanModel)) {
    return {
      ok: false,
      error: 'Tên model không hợp lệ. Chỉ dùng chữ, số và các ký tự . _ : / - (ví dụ: qwen2.5:7b).',
    };
  }
  try {
    const res = await fetch(`${checked.url}/api/pull`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: cleanModel, stream: false }),
      signal: AbortSignal.timeout(180000),
    });
    const text = await res.text();
    let parsed = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      // ignore non-json
    }
    if (!res.ok) {
      return {
        ok: false,
        error: parsed?.error || `Không tải được model ${cleanModel} (HTTP ${res.status}).`,
      };
    }
    if (parsed?.error) {
      return { ok: false, error: parsed.error };
    }
    return { ok: true, model: cleanModel, status: parsed?.status || 'success' };
  } catch (err) {
    return {
      ok: false,
      error: `Lỗi khi tải model ${cleanModel}: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export async function testProvider(provider) {
  if (!provider || typeof provider !== 'object') {
    return { ok: false, latencyMs: 0, models: [], status: 0, error: 'Thiếu thông tin nhà cung cấp.' };
  }
  const started = Date.now();
  if (provider.kind === 'ollama') {
    const res = await checkOllama(provider.baseUrl);
    return {
      ok: res.ok,
      latencyMs: Date.now() - started,
      models: res.models.map((m) => m.name),
      status: res.ok ? 200 : 0,
      error: res.error,
    };
  }
  const checked = validateHttpUrl(provider.baseUrl);
  if (!checked.ok) {
    return { ok: false, latencyMs: 0, models: [], status: 0, error: checked.error };
  }
  const baseUrl = normalizeOpenAiBaseUrl(checked.url);
  const endpoint = `${baseUrl}/models`;
  try {
    const res = await fetch(endpoint, {
      method: 'GET',
      headers: buildAuthHeaders(provider.apiKey),
      signal: AbortSignal.timeout(8000),
    });
    const latencyMs = Date.now() - started;
    const rawText = await res.text();
    let data = null;
    try {
      data = JSON.parse(rawText);
    } catch {
      // ignore
    }
    if (!res.ok) {
      const errMsg = data?.error?.message || data?.message || `HTTP ${res.status}`;
      return { ok: false, latencyMs, models: [], status: res.status, error: `Kết nối thất bại: ${errMsg}` };
    }
    const list = Array.isArray(data?.data) ? data.data : Array.isArray(data?.models) ? data.models : [];
    const models = list
      .map((item) => (typeof item === 'string' ? item : item?.id || item?.name || ''))
      .filter(Boolean);
    return { ok: true, latencyMs, models, status: res.status, error: null };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      models: [],
      status: 0,
      error: `Không gọi được ${endpoint}: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export async function quickChat({ provider, ollamaHost, model, messages }) {
  if (!Array.isArray(messages) || messages.length === 0) {
    return { ok: false, error: 'Chưa có nội dung tin nhắn.' };
  }
  const started = Date.now();
  const isLocalOllama = !provider || provider.kind === 'ollama';
  const targetModel = String(model || provider?.defaultModel || '').trim();
  if (!targetModel) {
    return { ok: false, error: 'Chưa chọn tên model để chat.' };
  }

  if (isLocalOllama) {
    const hostChecked = validateHttpUrl(provider?.baseUrl || ollamaHost || 'http://127.0.0.1:11434');
    if (!hostChecked.ok) {
      return { ok: false, error: hostChecked.error };
    }
    try {
      const res = await fetch(`${hostChecked.url}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: targetModel,
          messages,
          stream: false,
        }),
        signal: AbortSignal.timeout(60000),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        return {
          ok: false,
          error: data?.error || `Ollama báo lỗi HTTP ${res.status}.`,
        };
      }
      return {
        ok: true,
        reply: data?.message?.content || '',
        model: data?.model || targetModel,
        latencyMs: Date.now() - started,
        usage: {
          promptTokens: data?.prompt_eval_count || 0,
          completionTokens: data?.eval_count || 0,
        },
        error: null,
      };
    } catch (err) {
      return {
        ok: false,
        error: `Lỗi gọi Ollama: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  const baseChecked = validateHttpUrl(provider.baseUrl);
  if (!baseChecked.ok) {
    return { ok: false, error: baseChecked.error };
  }
  try {
    const res = await fetch(`${baseChecked.url}/chat/completions`, {
      method: 'POST',
      headers: buildAuthHeaders(provider.apiKey),
      body: JSON.stringify({
        model: targetModel,
        messages,
        stream: false,
      }),
      signal: AbortSignal.timeout(60000),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      return {
        ok: false,
        error: data?.error?.message || data?.message || `API trả lỗi HTTP ${res.status}.`,
      };
    }
    const reply = data?.choices?.[0]?.message?.content ?? '';
    return {
      ok: true,
      reply,
      model: data?.model || targetModel,
      latencyMs: Date.now() - started,
      usage: data?.usage || null,
      error: null,
    };
  } catch (err) {
    return {
      ok: false,
      error: `Lỗi gọi API nhà cung cấp: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
