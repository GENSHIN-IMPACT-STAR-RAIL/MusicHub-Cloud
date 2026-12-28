/**
 * 猫子爱吃洋柿子 - Vercel Serverless Function 入口 · © 2026 CatTomato
 *
 * 所有 /api/* 请求在此分发：
 *   /api/status, /api/config           站点与内置凭证状态
 *   /api/netease/*                     网易云音乐（内置 cookie.txt 对应凭证）
 *   /api/qq/*                          QQ 音乐（内置 credential.json 对应凭证）
 *
 * 页面内修改的凭证通过请求头 x-netease-cookie / x-qq-credential 传入，
 * 覆盖 config.json 中的默认值，无需服务器写文件。
 */

import { readFileSync } from "node:fs";
import { Client } from "../client.js";
import { Platform } from "../versioning.js";
import { Credential } from "../credential.js";
import { SearchType } from "../search.js";
import { parseSongFileType } from "../song_filetype.js";
import { QrLoginType } from "../login.js";
import { qrcDecrypt } from "../qrc.js";
import * as ne from "../netease.js";

const DEFAULT_CONFIG = JSON.parse(readFileSync(new URL("../config.json", import.meta.url), "utf8"));

function setCors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, x-netease-cookie, x-qq-credential");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
}

function ok(res, data, message = "success", status = 200) {
  res.status(status).json({ status, success: true, message, data });
}

function fail(res, message, status = 400) {
  res.status(status).json({ status, success: false, message });
}

function qqOk(res, data, meta) {
  res.status(200).json({ code: 0, message: "ok", data, ...(meta ? { meta } : {}) });
}

function qqFail(res, message, code = 500, status = 500) {
  res.status(status).json({ code, message, data: null });
}

async function readBody(req) {
  if (req.body && typeof req.body === "object" && !Buffer.isBuffer(req.body)) return req.body;
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return Object.fromEntries(new URLSearchParams(raw));
  }
}

function getCookie(req, body) {
  return req.headers["x-netease-cookie"] || body.cookie || DEFAULT_CONFIG.neteaseCookie || "";
}

function getQqCredential(req, body) {
  const fromHeader = req.headers["x-qq-credential"];
  if (fromHeader) {
    try {
      return JSON.parse(fromHeader);
    } catch {
      return DEFAULT_CONFIG.qqCredential || {};
    }
  }
  return body.credential || DEFAULT_CONFIG.qqCredential || {};
}

function makeQqClient(req, body) {
  return new Client({
    platform: Platform.ANDROID,
    credential: getQqCredential(req, body),
  });
}

function toHttps(u) {
  return typeof u === "string" ? u.replace(/^http:\/\//, "https://") : u;
}

function mask(text) {
  if (!text) return "";
  const s = String(text);
  return s.length <= 16 ? s : s.slice(0, 8) + "..." + s.slice(-6);
}

// ==================== 网易云 ====================

async function handleNetease(req, res, action, body, query) {
  const cookie = getCookie(req, body);

  if (action === "search") {
    const keyword = body.keyword || body.keywords || body.q;
    if (!keyword) return fail(res, "缺少 keyword");
    return ok(res, await ne.search(keyword, cookie, body.limit || 30), "搜索完成");
  }

  if (action === "song") {
    const raw = body.url || body.ids || body.id;
    if (!raw) return fail(res, "必须提供 id 或 url");
    const id = ne.extractId(raw);
    const level = body.level || "lossless";
    const type = body.type || "url";
    if (!ne.QUALITIES.includes(level)) return fail(res, `无效音质: ${level}`);
    if (type === "name") return ok(res, await ne.detail(id), "获取歌曲信息成功");
    if (type === "lyric") return ok(res, await ne.lyric(id, cookie), "获取歌词成功");
    if (type === "url") {
      const u = await ne.url(id, level, cookie);
      if (!u?.url) return fail(res, "无法获取音乐 URL，可能是版权限制、音质不支持或 Cookie 已失效", 404);
      return ok(res, {
        id: u.id,
        url: toHttps(u.url),
        level: u.level,
        quality_name: level,
        size: u.size,
        size_formatted: formatSize(u.size || 0),
        type: u.type,
        bitrate: u.br,
      }, "获取歌曲 URL 成功");
    }
    if (type === "json") {
      const songInfo = await ne.detail(id);
      const song = songInfo.songs?.[0];
      if (!song) return fail(res, "未找到歌曲信息", 404);
      const lyricInfo = await ne.lyric(id, cookie);
      const urlInfo = await ne.url(id, level, cookie);
      return ok(res, {
        id,
        name: song.name || "",
        ar_name: (song.ar || []).map((a) => a.name).join(", "),
        al_name: song.al?.name || "",
        pic: song.al?.picUrl || "",
        level: urlInfo?.level || level,
        lyric: lyricInfo?.lrc?.lyric || "",
        tlyric: lyricInfo?.tlyric?.lyric || "",
        url: toHttps(urlInfo?.url || ""),
        size: urlInfo?.size ? formatSize(urlInfo.size) : "获取失败",
      }, "获取歌曲信息成功");
    }
    return fail(res, `不支持的 type: ${type}`);
  }

  if (action === "playlist") {
    const id = body.id || query.get("id");
    if (!id) return fail(res, "缺少 id");
    return ok(res, { status: "success", playlist: await ne.playlist(id, cookie) }, "获取歌单详情成功");
  }

  if (action === "album") {
    const id = body.id || query.get("id");
    if (!id) return fail(res, "缺少 id");
    return ok(res, { status: 200, album: await ne.album(id, cookie) }, "获取专辑详情成功");
  }

  if (action === "download") {
    const id = ne.extractId(body.id || body.url);
    if (!id || !/^\d+$/.test(id)) return fail(res, "缺少有效的歌曲 id");
    const quality = body.quality || "lossless";
    if (!ne.QUALITIES.includes(quality)) return fail(res, `无效音质: ${quality}`);
    const info = await ne.downloadInfo(id, quality, cookie);
    if (body.format === "file") {
      const audio = await ne.fetchAudio(info.url, req.headers.range);
      res.status(audio.status);
      res.setHeader("Content-Type", audio.contentType);
      if (audio.contentRange) res.setHeader("Content-Range", audio.contentRange);
      const filename = `${info.name} [${quality}].${info.type}`;
      res.setHeader("Content-Disposition",
        `attachment; filename="music.${info.type}"; filename*=UTF-8''${encodeURIComponent(filename)}`);
      res.setHeader("X-Download-Filename", encodeURIComponent(filename));
      res.setHeader("X-Download-Message", "Download completed successfully");
      return res.send(audio.body);
    }
    return ok(res, info, "获取下载链接成功");
  }

  if (action === "proxy") {
    const audioUrl = query.get("url");
    if (!audioUrl) return fail(res, "缺少 url");
    const audio = await ne.fetchAudio(audioUrl, req.headers.range);
    res.status(audio.status);
    res.setHeader("Content-Type", audio.contentType);
    if (audio.contentRange) res.setHeader("Content-Range", audio.contentRange);
    return res.send(audio.body);
  }

  return fail(res, `未知网易云接口: ${action}`, 404);
}

function formatSize(bytes) {
  if (!bytes) return "0B";
  const units = ["B", "KB", "MB", "GB"];
  let size = Number(bytes);
  let i = 0;
  while (size >= 1024 && i < units.length - 1) { size /= 1024; i++; }
  return `${size.toFixed(2)}${units[i]}`;
}

// ==================== QQ 音乐 ====================

async function handleQq(req, res, path, body, query) {
  const client = makeQqClient(req, body);
  const q = (k) => query.get(k) || "";

  if (path === "health") {
    const cred = getQqCredential(req, body);
    return qqOk(res, { status: "ok", loggedIn: Boolean(cred.musickey && cred.musicid), musicid: cred.musicid || null });
  }

  // /search/*
  if (path === "search/hotkey") return qqOk(res, await client.search.getHotkey());
  if (path === "search/complete") {
    if (!q("keyword")) return qqFail(res, "keyword 必填", 400, 400);
    return qqOk(res, await client.search.complete(q("keyword")));
  }
  if (path === "search/quick") {
    if (!q("keyword")) return qqFail(res, "keyword 必填", 400, 400);
    return qqOk(res, await client.search.quickSearch(q("keyword")));
  }
  if (path === "search/general") {
    if (!body.keyword) return qqFail(res, "keyword 必填", 400, 400);
    return qqOk(res, await client.search.generalSearch(body.keyword, body.page ?? 1, body.num ?? 15, body.searchid ?? null, body.pageStart ?? null, body.highlight ?? true));
  }
  if (path === "search/byType") {
    if (!body.keyword) return qqFail(res, "keyword 必填", 400, 400);
    return qqOk(res, await client.search.searchByType(body.keyword, body.type ?? SearchType.SONG, body.num ?? 10, body.page ?? 1, body.searchid ?? null, body.highlight ?? true));
  }

  // /song/*
  if (path === "song/detail") {
    const mids = q("mids").split(",").filter(Boolean);
    if (!mids.length) return qqFail(res, "mids 必填", 400, 400);
    return qqOk(res, await client.song.getDetail(mids));
  }
  if (path === "song/urls") {
    const mids = q("mids").split(",").filter(Boolean);
    if (!mids.length) return qqFail(res, "mids 必填", 400, 400);
    const raw = q("type") || "MP3_128";
    const fileType = parseSongFileType(raw) || raw;
    const data = await client.song.getPlayUrls(mids, fileType);
    for (const item of Object.values(data || {})) {
      if (item && typeof item.url === "string") item.url = toHttps(item.url);
    }
    return qqOk(res, data);
  }
  if (path === "song/lyric") {
    const mid = q("mid");
    if (!mid) return qqFail(res, "mid 必填", 400, 400);
    const wantDecode = q("decode") !== "0";
    const data = await client.song.getLyrics(mid, { trans: true, roma: false, qrc: true });
    const out = { raw: data };
    if (wantDecode) {
      try {
        if (data.crypt === 1) {
          if (data.lyric) out.lyric = qrcDecrypt(data.lyric);
          if (data.trans) out.trans = qrcDecrypt(data.trans);
          if (data.roma) out.roma = qrcDecrypt(data.roma);
        } else {
          out.lyric = data.lyric ?? "";
          out.trans = data.trans ?? "";
          out.roma = data.roma ?? "";
        }
      } catch (e) {
        out.decodeError = `QRC 解密失败: ${e.message}`;
      }
    }
    return qqOk(res, out);
  }
  if (path === "song/similar") {
    const songid = q("songid") || q("id");
    if (!songid) return qqFail(res, "songid 必填", 400, 400);
    const data = await client.song.getSimilar(songid);
    const list = [];
    for (const group of data?.vecSongNew ?? []) {
      for (const entry of group.songs ?? []) if (entry?.track) list.push(entry.track);
    }
    return qqOk(res, { list, groups: data?.vecSongNew ?? [] });
  }
  if (path === "song/relatedSonglist") {
    if (!q("mid")) return qqFail(res, "mid 必填", 400, 400);
    return qqOk(res, await client.song.getRelatedSonglist(q("mid")));
  }

  // /user/*
  if (path === "user/self") return qqOk(res, await client.user.getSelfInfo());
  if (path === "user/info") return qqOk(res, await client.user.getUserInfo(q("uin")));
  if (path === "user/songlist") return qqOk(res, await client.user.getUserSonglist(q("uin"), Number(q("page") || 1), Number(q("num") || 30)));
  if (path === "user/follows") return qqOk(res, await client.user.getUserFollows(q("uin"), Number(q("page") || 1), Number(q("num") || 30)));
  if (path === "user/fans") return qqOk(res, await client.user.getUserFans(q("uin"), Number(q("page") || 1), Number(q("num") || 30)));
  if (path === "user/follow") return qqOk(res, await client.user.follow(String(body.uin || ""), Boolean(body.follow ?? true)));

  // /login/*
  if (path === "login/status") {
    const cred = getQqCredential(req, body);
    const expired = cred.musickey ? await client.login.checkExpired(new Credential(cred)) : false;
    return qqOk(res, { loggedIn: Boolean(cred.musickey && cred.musicid), expired, musicid: cred.musicid || null, file: "config.json / 浏览器本地凭证" });
  }
  if (path === "login/credential") {
    const cred = getQqCredential(req, body);
    const safe = {};
    for (const [k, v] of Object.entries(cred)) {
      safe[k] = ["musickey", "openid", "unionid", "accessToken", "refreshToken", "refreshKey", "encryptUin"].includes(k)
        ? (v ? "***" : "")
        : v;
    }
    return qqOk(res, { credential: body.raw === undefined ? safe : cred, file: "config.json" });
  }
  if (path === "login/qrcode") {
    const t = String(body.type || "qq");
    const type = t === "wx" ? QrLoginType.WX : t === "mobile" ? QrLoginType.MOBILE : QrLoginType.QQ;
    const qr = await client.login.getQrcode(type);
    return qqOk(res, { type: qr.type, mime: qr.mime, identifier: qr.identifier, data: qr.data.toString("base64") });
  }
  if (path === "login/checkQrcode") {
    if (!body.identifier) return qqFail(res, "identifier 必填", 400, 400);
    const type = body.type === "wx" ? QrLoginType.WX : QrLoginType.QQ;
    const result = await client.login.checkQrcode({ identifier: body.identifier, type, data: Buffer.alloc(0), mime: "" });
    return qqOk(res, { event: result.event, credential: result.credential ? result.credential.toJSON() : null });
  }
  if (path === "login/sendAuthcode") return qqOk(res, await client.login.sendAuthcode(body.phone, Number(body.countryCode ?? 86)));
  if (path === "login/phone") {
    const cred = await client.login.phoneAuthorize(body.phone, String(body.code || ""));
    return qqOk(res, cred.toJSON());
  }
  if (path === "login/refresh") {
    const cred = await client.login.refreshCredential(getQqCredential(req, body));
    return qqOk(res, cred.toJSON());
  }
  if (path === "login/logout") return qqOk(res, { ok: true });

  return qqFail(res, `未知 QQ 接口: ${path}`, 404, 404);
}

// ==================== 主入口 ====================

export default async function handler(req, res) {
  setCors(res);
  if (req.method === "OPTIONS") return res.status(204).end();

  const url = new URL(req.url || "/", "http://localhost");
  const query = url.searchParams;
  let path = url.pathname.replace(/^\/api\/?/, "").replace(/^\/+/, "");
  // 兼容 Vercel catch-all 把剩余路径放进 req.query.path 的情况
  if (!path && req.query?.path) {
    path = (Array.isArray(req.query.path) ? req.query.path : String(req.query.path).split("/")).join("/");
  }

  const body = ["GET", "HEAD", "DELETE"].includes(req.method) ? {} : await readBody(req);

  try {
    if (path === "status" || path === "config") {
      const nc = DEFAULT_CONFIG.neteaseCookie || "";
      const qc = DEFAULT_CONFIG.qqCredential || {};
      return qqOk(res, {
        netease: { configured: nc.includes("MUSIC_U="), preview: mask(nc), file: "config.json" },
        qq: { configured: Boolean(qc.musickey && qc.musicid), musicid: qc.musicid || null, file: "config.json" },
        defaultConfig: path === "config" ? DEFAULT_CONFIG : undefined,
      });
    }
    if (path.startsWith("netease/")) {
      return await handleNetease(req, res, path.slice("netease/".length), body, query);
    }
    if (path.startsWith("qq/")) {
      return await handleQq(req, res, path.slice("qq/".length), body, query);
    }
    return fail(res, `未知路径: ${path}`, 404);
  } catch (err) {
    console.error("[MusicHub]", path, err);
    if (path.startsWith("qq/")) return qqFail(res, err.message || "QQ 音乐服务异常", 500, 500);
    return fail(res, err.message || "服务异常", 500);
  }
}
