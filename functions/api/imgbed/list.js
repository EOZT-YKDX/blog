/**
 * 图床文件列表代理
 * 路由：GET /api/imgbed/list
 * 作用：携带服务端 IMGBED_API_TOKEN，一次性拉取指定目录树下的全部文件并拼成同源直链。
 * 目录：通过 ?dir= 传入，白名单仅限 /album、/avatar、/icons、/sponsor，缺省回退 /album。
 * 上游：CloudFlare-ImgBed /api/manage/list?dir={dir}&recursive=true&count=-1
 *       - recursive=true → includeSubdirFiles，递归包含子目录文件
 *       - count=-1        → 跳过切片，返回全部
 *       返回 { files: [{ name, metadata }], totalCount, returnedCount }
 *       其中 name 即文件 fullId（如 album/night-market/xxx.webp），直链 = https://fileassets.us.ci/file/{fullId}
 * 安全：Token 只存在服务端环境变量；本接口为只读，供公开页面使用，不走访问口令校验。
 */

const UPSTREAM = "https://fileassets.us.ci";
const DEFAULT_DIR = "/album";
const ALLOWED_DIRS = ["/album", "/avatar", "/icons", "/sponsor"];

// 归一化并校验 ?dir= 参数：统一成以 "/" 开头、无结尾斜杠的形式，非白名单返回 null
function normalizeDir(raw) {
    if (typeof raw !== "string" || raw.trim() === "") {
        return DEFAULT_DIR;
    }
    const dir = "/" + raw.trim().replace(/^\/+/, "").replace(/\/+$/, "");
    return ALLOWED_DIRS.indexOf(dir) === -1 ? null : dir;
}

function json(data, status) {
    return new Response(JSON.stringify(data), {
        status: status || 200,
        headers: { "Content-Type": "application/json; charset=utf-8" }
    });
}

function isObject(value) {
    return value !== null && typeof value === "object";
}

// 把 fullId 拼成图床同源直链；fullId 可能带目录层级（如 album/night-market/xxx.webp），逐段编码、保留 "/"
function buildFileUrl(name) {
    const encoded = String(name).split("/").map(function (segment) {
        return encodeURIComponent(segment);
    }).join("/");
    return UPSTREAM + "/file/" + encoded;
}

// 把上游 files 数组中的条目转成列表页需要的结构；rootDir 为当前白名单目录（如 /album、/avatar）
function buildItem(file, rootDir) {
    if (typeof file === "string") file = { name: file };
    if (!isObject(file)) return null;

    const name = file.name || file.id || file.filename || "";
    if (!name) return null;

    const metadata = isObject(file.metadata) ? file.metadata : {};

    // fullId 形如 album/night-market/xxx.webp，截取目录部分作为子目录标识
    const slash = name.lastIndexOf("/");
    let path = slash === -1 ? "" : name.slice(0, slash);
    // 去掉当前根目录前缀，只保留相对子目录（如 album/night-market → night-market）
    const rootKey = rootDir.replace(/^\//, "");
    if (path === rootKey) {
        path = "";
    } else if (path.indexOf(rootKey + "/") === 0) {
        path = path.slice(rootKey.length + 1);
    }

    return {
        name: metadata.Filename || metadata.FileName || (slash === -1 ? name : name.slice(slash + 1)) || "图片",
        path: path,
        url: buildFileUrl(name),
        size: metadata.Size || metadata.size || 0,
        time: metadata.TimeStamp || metadata.TimeStampDate || ""
    };
}

export async function onRequestGet({ request, env }) {
    const token = env.IMGBED_API_TOKEN;
    if (!token) {
        return json({ ok: false, error: "服务端未配置 IMGBED_API_TOKEN" }, 500);
    }

    const dir = normalizeDir(new URL(request.url).searchParams.get("dir"));
    if (!dir) {
        return json({ ok: false, error: "dir 参数无效，仅支持 /album、/avatar、/icons、/sponsor" }, 400);
    }

    let upstream;
    try {
        upstream = await fetch(UPSTREAM + "/api/manage/list?dir=" + dir + "&recursive=true&count=-1", {
            method: "GET",
            headers: { Authorization: "Bearer " + token }
        });
    } catch (error) {
        return json({ ok: false, error: "无法连接图床服务，请稍后重试" }, 502);
    }

    let data = null;
    try {
        data = await upstream.json();
    } catch (error) {
        /* 上游返回非 JSON 时忽略 */
    }

    if (!upstream.ok) {
        let message = data && (data.message || data.msg || data.error);
        if (upstream.status === 401 || upstream.status === 403) {
            message = (message ? message + "；" : "") + "请确认 IMGBED_API_TOKEN 具备 list（列表/读取）权限";
        }
        return json({ ok: false, error: message || "上游列表请求失败（HTTP " + upstream.status + "）" }, upstream.status || 500);
    }

    const files = data && Array.isArray(data.files) ? data.files : [];
    const items = files.map(function (file) { return buildItem(file, dir); }).filter(function (item) { return !!item; });

    // 一次性返回全部，无需分页
    return json({ ok: true, total: items.length, hasMore: false, items: items });
}