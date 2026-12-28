/**
 * 猫子爱吃洋柿子 · 网易云音乐接口 Node.js 实现 · © 2026 CatTomato
 * eapi 参数加密：MD5 摘要 + AES-128-ECB(PKCS7)，与官方客户端一致。
 */

import { createHash, createCipheriv } from "node:crypto";

const AES_KEY = Buffer.from("e82ckenh8dichen8");
const UA = "Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Safari/537.36 Chrome/91.0.4472.164 NeteaseMusicDesktop/2.10.2.200154";
const REFERER = "https://music.163.com/";
const DEFAULT_COOKIES = { os: "pc", appver: "", osver: "", deviceId: "pyncm!" };

const SONG_URL_V1 = "https://interface3.music.163.com/eapi/song/enhance/player/url/v1";
const SONG_DETAIL_V3 = "https://interface3.music.163.com/api/v3/song/detail";
const LYRIC_API = "https://interface3.music.163.com/api/song/lyric";
const SEARCH_API = "https://music.163.com/api/cloudsearch/pc";
const PLAYLIST_DETAIL_API = "https://music.163.com/api/v6/playlist/detail";
const ALBUM_DETAIL_API = "https://music.163.com/api/v1/album/";

export const QUALITIES = [
  "standard", "exhigh", "lossless", "hires", "sky",
  "jyeffect", "jymaster", "vivid", "dolby",
];

export function parseCookieString(text) {
  const out = {};
  if (!text) return out;
  for (const pair of String(text).split(/[;\n]/)) {
    const idx = pair.indexOf("=");
    if (idx < 1) continue;
    const k = pair.slice(0, idx).trim();
    const v = pair.slice(idx + 1).trim();
    if (k && v) out[k] = v;
  }
  return out;
}

function cookieHeader(cookie) {
  return Object.entries({ ...DEFAULT_COOKIES, ...parseCookieString(cookie) })
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
}

function encryptParams(url, payload) {
  const path = new URL(url).pathname.replace("/eapi/", "/api/");
  const body = JSON.stringify(payload);
  const digest = createHash("md5")
    .update(`nobody${path}use${body}md5forencrypt`, "utf8")
    .digest("hex");
  const text = `${path}-36cd479b6b5-${body}-36cd479b6b5-${digest}`;
  const cipher = createCipheriv("aes-128-ecb", AES_KEY, null);
  return Buffer.concat([cipher.update(text, "utf8"), cipher.final()]).toString("hex");
}

async function postForm(url, form, cookie = "") {
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "User-Agent": UA,
      "Referer": REFERER,
      "Content-Type": "application/x-www-form-urlencoded",
      "Cookie": cookieHeader(cookie),
    },
    body: new URLSearchParams(form),
  });
  if (!res.ok) throw new Error(`网易云请求失败: HTTP ${res.status}`);
  return res.json();
}

async function getJson(url, cookie = "") {
  const res = await fetch(url, {
    headers: {
      "User-Agent": UA,
      "Referer": REFERER,
      "Cookie": cookieHeader(cookie),
    },
  });
  if (!res.ok) throw new Error(`网易云请求失败: HTTP ${res.status}`);
  return res.json();
}

const MAGIC = "3go8&$8*3*3h0k(2)2";
export function picUrl(picId, size = 300) {
  if (picId == null || picId === "") return "";
  const s = String(picId)
    .split("")
    .map((c, i) => String.fromCharCode(c.charCodeAt(0) ^ MAGIC.charCodeAt(i % MAGIC.length)))
    .join("");
  const enc = createHash("md5")
    .update(s, "utf8")
    .digest("base64")
    .replace(/\//g, "_")
    .replace(/\+/g, "-");
  return `https://p3.music.126.net/${enc}/${picId}.jpg?param=${size}y${size}`;
}

export function extractId(input) {
  const s = String(input ?? "").trim();
  if (s.includes("163cn.tv")) return s;
  const m = s.match(/[?&]id=(\d+)/);
  if (m) return m[1];
  const pure = s.match(/^\d+$/);
  return pure ? s : s;
}

export async function search(keywords, cookie = "", limit = 30) {
  const data = await postForm(SEARCH_API, { s: keywords, type: 1, limit: String(Math.min(Number(limit) || 30, 100)) }, cookie);
  if (data.code !== 200) throw new Error(data.message || "搜索失败");
  return (data.result?.songs || []).map((item) => ({
    id: item.id,
    name: item.name,
    artists: (item.ar || []).map((a) => a.name).join("/"),
    album: item.al?.name || "",
    picUrl: item.al?.picUrl || "",
  }));
}

export async function detail(id) {
  const data = await postForm(SONG_DETAIL_V3, { c: JSON.stringify([{ id: Number(id), v: 0 }]) });
  if (data.code !== 200) throw new Error(data.message || "获取歌曲详情失败");
  return data;
}

export async function url(id, level = "lossless", cookie = "") {
  if (!QUALITIES.includes(level)) throw new Error(`不支持的音质: ${level}`);
  const header = {
    os: "pc",
    appver: "",
    osver: "",
    deviceId: "pyncm!",
    requestId: String(Math.floor(20000000 + Math.random() * 10000000)),
  };
  const payload = {
    ids: [Number(id)],
    level,
    encodeType: level === "dolby" ? "mp4" : "flac",
    header: JSON.stringify(header),
  };
  if (level === "sky") payload.immerseType = "c51";
  const params = encryptParams(SONG_URL_V1, payload);
  const data = await postForm(SONG_URL_V1, { params }, cookie);
  if (data.code !== 200) throw new Error(data.message || "获取歌曲 URL 失败");
  return data.data?.[0] || null;
}

export async function lyric(id, cookie = "") {
  const data = await postForm(LYRIC_API, {
    id: String(id), cp: "false", tv: "0", lv: "0", rv: "0", kv: "0", yv: "0", ytv: "0", yrv: "0",
  }, cookie);
  if (data.code !== 200) throw new Error(data.message || "获取歌词失败");
  return data;
}

export async function playlist(id, cookie = "") {
  const data = await postForm(PLAYLIST_DETAIL_API, { id: String(id) }, cookie);
  if (data.code !== 200) throw new Error(data.message || "获取歌单失败");
  const pl = data.playlist || {};
  const info = {
    id: pl.id,
    name: pl.name,
    coverImgUrl: pl.coverImgUrl,
    creator: pl.creator?.nickname || "",
    trackCount: pl.trackCount,
    description: pl.description || "",
    tracks: [],
  };
  const ids = (pl.trackIds || []).map((t) => t.id);
  for (let i = 0; i < ids.length; i += 100) {
    const batch = ids.slice(i, i + 100);
    const songs = await postForm(SONG_DETAIL_V3, {
      c: JSON.stringify(batch.map((sid) => ({ id: Number(sid), v: 0 }))),
    }, cookie);
    for (const s of songs.songs || []) {
      info.tracks.push({
        id: s.id,
        name: s.name,
        artists: (s.ar || []).map((a) => a.name).join("/"),
        album: s.al?.name || "",
        picUrl: s.al?.picUrl || "",
      });
    }
  }
  return info;
}

export async function album(id, cookie = "") {
  const data = await getJson(ALBUM_DETAIL_API + encodeURIComponent(id), cookie);
  if (data.code !== 200) throw new Error(data.message || "获取专辑失败");
  const al = data.album || {};
  return {
    id: al.id,
    name: al.name,
    coverImgUrl: picUrl(al.pic),
    artist: al.artist?.name || "",
    publishTime: al.publishTime,
    description: al.description || "",
    songs: (data.songs || []).map((s) => ({
      id: s.id,
      name: s.name,
      artists: (s.ar || []).map((a) => a.name).join("/"),
      album: s.al?.name || "",
      picUrl: picUrl(s.al?.pic),
    })),
  };
}

export async function downloadInfo(id, quality = "lossless", cookie = "") {
  const songRes = await detail(id);
  const song = songRes.songs?.[0];
  if (!song) throw new Error("未找到歌曲信息");
  const urlRes = await url(id, quality, cookie);
  if (!urlRes?.url) throw new Error("无法获取音乐下载链接，可能是版权限制、音质不支持或 Cookie 已失效");
  return {
    id,
    name: song.name,
    artists: (song.ar || []).map((a) => a.name).join(", "),
    album: song.al?.name || "",
    pic: song.al?.picUrl || "",
    level: urlRes.level || quality,
    type: urlRes.type || "mp3",
    size: urlRes.size || 0,
    url: String(urlRes.url || "").replace(/^http:\/\//, "https://"),
  };
}

/** 代理拉取音频（用于 CDN 防盗链场景） */
export async function fetchAudio(audioUrl, range) {
  const headers = { "User-Agent": UA, "Referer": REFERER };
  if (range) headers.Range = range;
  const res = await fetch(audioUrl, { headers });
  if (!res.ok && res.status !== 206) throw new Error(`音频代理失败: HTTP ${res.status}`);
  return {
    status: res.status,
    contentType: res.headers.get("content-type") || "audio/mpeg",
    contentLength: res.headers.get("content-length"),
    contentRange: res.headers.get("content-range"),
    body: Buffer.from(await res.arrayBuffer()),
  };
}
