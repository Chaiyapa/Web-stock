/**
 * FORGE STOCK FUTURE X — API Connector Layer (File 2/2)
 * ตัวเชื่อมต่อข้อมูลกับ Google Apps Script Web App API (StockFlow)
 */

(function (window) {
  'use strict';

  const KNOWN_FACTORIES = ['โรงงานบางพลี', 'โรงงานชลบุรี', 'โรงงานรังสิต'];

  const API = {
    connected: false,
    apiVersion: null,
    latency: null,
    lastChecked: null,
    lastInspectorData: null,
    isGASContainer: typeof window.google !== 'undefined' && window.google?.script?.run !== undefined,

    getEndpoint() {
      return window.STOCKFLOW_CONFIG?.apiUrl || window.STOCKFLOW_API_URL || '';
    },

    setEndpoint() { throw new Error('กำหนด URL ส่วนกลางใน config.js เท่านั้น'); },
    initUrl() {},

    /**
     * ตรวจสอบการเชื่อมต่อ (action=ping)
     */
    async checkConnection() {
      const endpoint = this.getEndpoint();
      if (!endpoint && !this.isGASContainer) {
        this.updateStatus(false, null, 'ไม่ได้กำหนด URL ของ API');
        return false;
      }

      if (this.isGASContainer) {
        this.updateStatus(true, 'Native GAS', 'เชื่อมต่อตรงใน Google Apps Script');
        return true;
      }

      const t0 = performance.now();
      try {
        const url = new URL(endpoint);
        url.searchParams.set('action', 'ping');
        url.searchParams.set('_t', Date.now());

        const response = await fetch(url.toString(), {
          method: 'GET',
          mode: 'cors',
          cache: 'no-store',
          redirect: 'follow',
          headers: { 'Accept': 'application/json, text/plain, */*' }
        });

        const elapsed = Math.round(performance.now() - t0);
        this.latency = elapsed;
        this.lastChecked = new Date().toISOString();

        if (response.ok) {
          const text = await response.text();
          try {
            const data = JSON.parse(text);
            if (data && data.success) {
              this.apiVersion = data.apiVersion || '7.0.0';
              this.updateStatus(true, this.apiVersion, `เชื่อมต่อสำเร็จ (${elapsed}ms)`);
              return true;
            }
          } catch (pe) {}
          this.updateStatus(false, null, 'API ไม่ตอบข้อมูล JSON ที่ยืนยันได้');
          return false;
        } else {
          this.updateStatus(false, null, `เซิร์ฟเวอร์ตอบกลับรหัส ${response.status}`);
          return false;
        }
      } catch (err) {
        const elapsed = Math.round(performance.now() - t0);
        this.latency = elapsed;
        this.lastChecked = new Date().toISOString();
        this.updateStatus(false, null, 'ออฟไลน์ / ใช้ Local Cache');
        return false;
      }
    },

    /**
     * ดึงรายการขอเบิกจาก Google Sheet แยกตามโรงงาน (action=getRequests)
     * ข้อมูลที่ส่งกลับ:
     * - headers: ["วันที่/เวลา", "เขตโรงงาน", "หน่วยงาน", "ชื่อผู้เบิก", "สินค้าที่ขอเบิก", "ไซร์/ขนาด", "จำนวน", "หมายเหตุ", "สถานะ", "ผู้อนุมัติ", "วันที่ดำเนินการ"]
     * - data: [[ ... ], [ ... ]]
     */
    async getRequests(factory = 'โรงงานบางพลี') {
      const endpoint = this.getEndpoint();
      if (!endpoint) throw new Error('ไม่พบ STOCKFLOW_API_URL');

      const t0 = performance.now();
      const url = new URL(endpoint);
      url.searchParams.set('action', 'getRequests');
      url.searchParams.set('factory', factory);
      url.searchParams.set('_t', Date.now());

      const res = await fetch(url.toString(), {
        method: 'GET',
        mode: 'cors',
        cache: 'no-store',
        redirect: 'follow'
      });

      const elapsed = Math.round(performance.now() - t0);
      const text = await res.text();
      let json;
      try {
        json = JSON.parse(text);
      } catch (e) {
        throw new Error('API ตอบกลับข้อมูลไม่ใช่ JSON');
      }

      this.lastInspectorData = {
        endpoint: url.toString(),
        action: 'getRequests',
        factory,
        timestamp: new Date().toISOString(),
        latency: elapsed,
        response: json
      };

      window.dispatchEvent(new CustomEvent('stockflow:inspector', { detail: this.lastInspectorData }));
      return json;
    },

    /**
     * ดึงรายการคำขอเบิกจากทุกโรงงานที่ระบบรองรับ
     */
    async getAllRequests() {
      const allRows = [];
      let lastHeaders = [];
      const factoryResults = {};

      for (const fac of KNOWN_FACTORIES) {
        try {
          const res = await this.getRequests(fac);
          if (res && res.success && Array.isArray(res.data)) {
            lastHeaders = res.headers || lastHeaders;
            factoryResults[fac] = res.data;
            res.data.forEach((row, idx) => {
              allRows.push({
                raw: row,
                factory: fac,
                id: `REQ-${fac}-${res.rowNumbers?.[idx] || idx + 2}`,
                sheetRow: res.rowNumbers?.[idx] || null,
                timestamp: row[0] || '',
                region: row[1] || fac,
                department: row[2] || '',
                requester: row[3] || '',
                product: row[4] || '',
                size: row[5] || '',
                qty: Number(row[6]),
                note: row[7] || '',
                status: row[8] || 'รออนุมัติ',
                approver: row[9] || '',
                processedDate: row[10] || ''
              });
            });
          }
        } catch (e) {
          console.warn(`Error fetching requests for ${fac}:`, e.message);
        }
      }

      return {
        success: true,
        headers: lastHeaders,
        count: allRows.length,
        data: allRows,
        byFactory: factoryResults
      };
    },

    /**
     * ดึงสต็อกของโรงงานปลายทาง (action=getStock)
     */
    async getStock(factory = 'โรงงานบางพลี') {
      const endpoint = this.getEndpoint();
      if (!endpoint) throw new Error('ไม่พบ STOCKFLOW_API_URL');

      const t0 = performance.now();
      const url = new URL(endpoint);
      url.searchParams.set('action', 'getStock');
      url.searchParams.set('factory', factory);
      url.searchParams.set('_t', Date.now());

      const res = await fetch(url.toString(), {
        method: 'GET',
        mode: 'cors',
        cache: 'no-store',
        redirect: 'follow'
      });

      const elapsed = Math.round(performance.now() - t0);
      const text = await res.text();
      let json = JSON.parse(text);

      this.lastInspectorData = {
        endpoint: url.toString(),
        action: 'getStock',
        factory,
        timestamp: new Date().toISOString(),
        latency: elapsed,
        response: json
      };

      window.dispatchEvent(new CustomEvent('stockflow:inspector', { detail: this.lastInspectorData }));
      return json;
    },

    /**
     * บันทึกคำขอเบิกไปยัง API (saveRequest)
     * ข้อมูลที่ส่งไป (Request Payload):
     * {
     *   action: 'saveRequest',
     *   factory: 'โรงงานบางพลี',
     *   department: 'แผนกผลิต กะ 1',
     *   requester: 'สมชาย ใจดี',
     *   products: [{ name: 'เสื้อช็อปแขนสั้น', size: 'L', quantity: 2 }],
     *   note: 'ขอเบิกด่วน'
     * }
     * ข้อมูลที่ตอบกลับ (Response Payload):
     * {
     *   success: true,
     *   message: 'บันทึกข้อมูลเรียบร้อยแล้ว',
     *   requestId: 'REQ-BP01-...',
     *   timestamp: '...'
     * }
     */
    async saveRequest(data) {
      if (!data?.factory || !data?.requester || !Array.isArray(data.products) || !data.products.length) {
        throw new Error('ข้อมูลคำขอเบิกไม่ครบถ้วน');
      }
      if (this.isGASContainer) {
        const result=await new Promise((resolve,reject)=>window.google.script.run.withSuccessHandler(resolve).withFailureHandler(reject).saveRequest(data));
        if(!result?.success)throw new Error(result?.message||'Google Sheets ไม่ยืนยันการบันทึก');
        return result;
      }
      const url = new URL(this.getEndpoint());
      // Match the supplied Gs backend: action=addRequest (not saveRequest).
      url.searchParams.set('action','addRequest');
      for(const field of ['factory','department','requester','note'])url.searchParams.set(field,data[field]||'');
      url.searchParams.set('products',JSON.stringify(data.products));
      url.searchParams.set('_t',Date.now());
      let response;
      try { response=await fetch(url.toString(),{method:'GET',mode:'cors',cache:'no-store',redirect:'follow'}); }
      catch(e){throw new Error('ไม่ทราบผลการบันทึก Google Sheets — ตรวจสอบชีตก่อนส่งซ้ำ');}
      let result;
      try { result=await response.json(); } catch(e){throw new Error('Google Sheets ไม่ตอบ JSON — ตรวจสอบชีตก่อนส่งซ้ำ');}
      if(!response.ok||!result?.success)throw new Error(result?.message||'Google Sheets ไม่ยืนยันการบันทึก');
      return result;
    },

    updateStatus(connected, version, message) {
      this.connected = connected;
      if (version) this.apiVersion = version;
      const detail = {
        connected,
        apiVersion: this.apiVersion,
        latency: this.latency,
        message,
        url: this.getEndpoint()
      };
      window.dispatchEvent(new CustomEvent('stockflow:status', { detail }));
    },

    async callServer(method, ...args) {
      if (this.isGASContainer) {
        return new Promise((resolve, reject) => {
          window.google.script.run
            .withSuccessHandler(resolve)
            .withFailureHandler(err => reject(new Error(err?.message || String(err))))
            [method](...args);
        });
      }

      if (method === 'saveRequest') return this.saveRequest(args[0]);
      if (method === 'getRequests') return this.getRequests(args[0]);
      if (method === 'getAllRequests') return this.getAllRequests();
      if (method === 'getStock') return this.getStock(args[0]);
      if (method === 'ping') return this.checkConnection();

      const endpoint = this.getEndpoint();
      if (!endpoint) throw new Error('ไม่พบ STOCKFLOW_API_URL');

      const params = new URLSearchParams();
      params.set('action', method);
      params.set('_t', Date.now());

      const res = await fetch(`${endpoint}?${params.toString()}`, {
        method: 'GET',
        redirect: 'follow'
      });
      return res.json();
    }
  };

  API.initUrl();
  window.StockFlowAPI = API;

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => API.checkConnection());
    } else {
      API.checkConnection();
    }
  }

})(window);
