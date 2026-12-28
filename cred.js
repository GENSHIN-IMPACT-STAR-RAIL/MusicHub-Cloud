/**
 * © 2026 CatTomato
 * 本地凭证与 API 地址管理：仓库 config.json 提供默认凭证，
 * 页面内修改的凭证保存在浏览器 localStorage，请求时随自定义头交给云函数。
 * 默认走同源 /api/*（Vercel 零配置）；若部署在 GitHub Pages，
 * 在首页填入 Vercel 站点地址后，所有请求自动转发到该后端。
 */
(function () {
  const KEY_NC = "mh_netease_cookie";
  const KEY_QC = "mh_qq_credential";
  const KEY_API = "mh_api_base";

  window.MusicHub = {
    getApiBase() {
      return (localStorage.getItem(KEY_API) || "").replace(/\/+$/, "");
    },
    setApiBase(v) {
      const u = String(v || "").trim().replace(/\/+$/, "");
      if (u) localStorage.setItem(KEY_API, u);
      else localStorage.removeItem(KEY_API);
    },
    apiUrl(url) {
      const base = this.getApiBase();
      const s = String(url || "");
      if (!base || /^https?:\/\//i.test(s)) return s;
      return base + "/" + s.replace(/^\/+/, "");
    },
    apiFetch(url, options) {
      return fetch(this.apiUrl(url), options);
    },
    setupJquery($) {
      $.ajaxPrefilter(function (options) {
        options.url = window.MusicHub.apiUrl(options.url);
        options.headers = Object.assign({}, options.headers || {}, window.MusicHub.neteaseHeaders());
      });
    },
    getCookie() {
      return localStorage.getItem(KEY_NC) || "";
    },
    setCookie(v) {
      if (v) localStorage.setItem(KEY_NC, String(v).trim());
      else localStorage.removeItem(KEY_NC);
    },
    getCredential() {
      return localStorage.getItem(KEY_QC) || "";
    },
    setCredential(v) {
      if (v) localStorage.setItem(KEY_QC, typeof v === "string" ? v.trim() : JSON.stringify(v));
      else localStorage.removeItem(KEY_QC);
    },
    neteaseHeaders() {
      const c = this.getCookie();
      return c ? { "x-netease-cookie": c } : {};
    },
    qqHeaders() {
      const c = this.getCredential();
      return c ? { "x-qq-credential": c } : {};
    },
    neteaseFetch(url, options) {
      const opt = Object.assign({}, options || {});
      opt.headers = Object.assign({}, opt.headers || {}, this.neteaseHeaders());
      return fetch(this.apiUrl(url), opt);
    },
    qqFetch(url, options) {
      const opt = Object.assign({}, options || {});
      opt.headers = Object.assign({}, opt.headers || {}, this.qqHeaders());
      return fetch(this.apiUrl(url), opt);
    },
  };
})();
