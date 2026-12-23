// FORGE central inventory: Supabase Auth + PostgREST (no service role key in browser).
export class ForgeCloudClient {
  constructor(url, key, storage = globalThis.sessionStorage, request = globalThis.fetch) {
    this.url = String(url || '').replace(/\/$/, '');
    this.key = String(key || '');
    this.storage = storage;
    // Bind Web API fetch to its browser global; calling it as a client method can throw Illegal invocation.
    this.request = request.bind(globalThis);
    this.session = null;
    this.sessionKey = 'forge_cloud_session_v1:' + this.url;
    this.configured = /^https:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(this.url) && !!this.key && !this.key.startsWith('sb_secret_');
    if (this.configured) {
      try { this.session = JSON.parse(this.storage.getItem(this.sessionKey)); } catch {}
    }
  }
  setSession(data) {
    if (!data?.access_token || !data?.user?.id || !data?.refresh_token) throw new Error('ไม่พบข้อมูลเข้าสู่ระบบ');
    this.session = { access_token: data.access_token, refresh_token: data.refresh_token, user: { id: data.user.id }, expires_at: data.expires_at || Math.floor(Date.now()/1000) + (data.expires_in || 3600) };
    try { this.storage.setItem(this.sessionKey, JSON.stringify(this.session)); } catch {}
  }
  clearSession() {
    this.session = null;
    try { this.storage.removeItem(this.sessionKey); } catch {}
  }
  async call(path, options = {}, token = null) {
    if (!this.configured) throw new Error('ยังไม่ได้ตั้งค่า Supabase');
    const response = await this.request(this.url + path, {
      ...options,
      cache: 'no-store',
      headers: { apikey: this.key, 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(options.headers || {}) }
    });
    let data;
    try { data = await response.json(); } catch {}
    if (!response.ok) {
      const error = new Error(data?.msg || data?.message || data?.error_description || ('HTTP ' + response.status));
      error.status = response.status;
      throw error;
    }
    return data;
  }
  async login(email, password) {
    this.clearSession();
    const data = await this.call('/auth/v1/token?grant_type=password', { method: 'POST', body: JSON.stringify({email,password}) });
    this.setSession(data);
  }
  async token() {
    if (!this.session) throw new Error('โปรดเข้าสู่ระบบ');
    if (this.session.expires_at > Math.floor(Date.now()/1000) + 60) return this.session.access_token;
    try {
      const data = await this.call('/auth/v1/token?grant_type=refresh_token', {method:'POST', body:JSON.stringify({refresh_token:this.session.refresh_token})});
      this.setSession(data);
      return this.session.access_token;
    } catch(e) {
      if (e.status === 400 || e.status === 401) this.clearSession();
      throw e;
    }
  }
  async logout() {
    const token = this.session?.access_token;
    this.clearSession();
    if (token) try { await this.call('/auth/v1/logout', {method:'POST'}, token); } catch {}
  }
  async read() {
    const token = await this.token();
    const owner = encodeURIComponent(this.session.user.id);
    const rows = await this.call('/rest/v1/forge_inventory?select=owner,revision,payload,last_write_id&owner=eq.'+owner,{},token);
    if (!Array.isArray(rows)) throw new Error('ข้อมูลฐานข้อมูลไม่ถูกต้อง');
    return rows[0] || null;
  }
  async initialize(payload) {
    const token = await this.token();
    const id = globalThis.crypto.randomUUID();
    const rows = await this.call('/rest/v1/forge_inventory',{method:'POST',headers:{Prefer:'return=representation'},body:JSON.stringify({owner:this.session.user.id,revision:1,payload,last_write_id:id})},token);
    if (!rows?.[0]) throw new Error('ไม่สามารถสร้างข้อมูลคลังกลาง');
    return rows[0];
  }
  async save(payload, revision) {
    const token = await this.token();
    const owner = encodeURIComponent(this.session.user.id);
    const id = globalThis.crypto.randomUUID();
    try {
      const rows = await this.call('/rest/v1/forge_inventory?owner=eq.'+owner+'&revision=eq.'+revision,{method:'PATCH',headers:{Prefer:'return=representation'},body:JSON.stringify({revision:revision+1,payload,last_write_id:id,updated_at:new Date().toISOString()})},token);
      if (!Array.isArray(rows) || rows.length!==1) throw new Error('ข้อมูลถูกแก้จากเครื่องอื่น โปรดตรวจสอบยอดล่าสุดและทำรายการใหม่');
      return rows[0];
    } catch(error) {
      // A network response can be lost after commit. Verify our write ID before reporting failure.
      const latest = await this.read().catch(()=>null);
      if (latest?.last_write_id === id) return latest;
      error.latest = latest;
      throw error;
    }
  }
}
if (typeof window !== 'undefined') {
  window.ForgeCloud = new ForgeCloudClient(import.meta.env?.VITE_SUPABASE_URL, import.meta.env?.VITE_SUPABASE_PUBLISHABLE_KEY);
}
