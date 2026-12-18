/**
 * 圣诞树管理代理接口
 * 路由：/api/admin/christmas/* （Pages Functions 通配 [[path]]）
 * 作用：把博客后台对圣诞树项目的管理请求转发到圣诞树项目的 /api/admin/*，
 *       由服务端注入 X-Admin-Key，浏览器永远拿不到 CHRISTMAS_ADMIN_API_KEY。
 * 鉴权：本路由位于 /api/admin/ 下，自动复用 /api/admin/_middleware.js
 *       的 X-Admin-Password + ADMIN_PASSWORD 口令校验（与评论审核后台同一套）。
 * 说明：本次用 fetch + 环境变量实现；后续同账号可迁移为 Service Binding。
 */

// 博客侧路由前缀与上游目标前缀
const PROXY_PREFIX = "/api/admin/christmas";
const UPSTREAM_SUFFIX = "/api/admin/";

// 需要透传请求体的方法
const BODY_METHODS = new Set(["POST", "PATCH", "PUT"]);

// 上游超时时间（毫秒）
const UPSTREAM_TIMEOUT = 15000;

function json(data, status) {
    return new Response(JSON.stringify(data), {
        status: status || 200,
        headers: { "Content-Type": "application/json; charset=utf-8" }
    });
}

// 校验环境变量并拼接上游完整 URL；出错时返回 5xx JSON
function buildUpstreamUrl(request, env) {
    const base = String(env.CHRISTMAS_API_BASE || "").trim().replace(/\/+$/, "");
    if (!base) {
        return { error: json({ ok: false, error: "服务端未配置 CHRISTMAS_API_BASE" }, 500) };
    }
    const key = String(env.CHRISTMAS_ADMIN_API_KEY || "").trim();
    if (!key) {
        return { error: json({ ok: false, error: "服务端未配置 CHRISTMAS_ADMIN_API_KEY" }, 500) };
    }

    const url = new URL(request.url);

    // 从原始 pathname 中截取上游相对路径，保留原始 URL 编码
    let rel = "";
    if (url.pathname === PROXY_PREFIX) {
        rel = "";
    } else if (url.pathname.startsWith(PROXY_PREFIX + "/")) {
        rel = url.pathname.slice(PROXY_PREFIX.length + 1);
    } else {
        return { error: json({ ok: false, error: "无效的代理路径" }, 404) };
    }

    if (!rel) {
        return { error: json({ ok: false, error: "缺少上游路径（示例：/api/admin/christmas/trees）" }, 404) };
    }

    // 透传 query string（圣诞树管理接口支持 ?q= 等参数）
    return { url: base + UPSTREAM_SUFFIX + rel + url.search, key };
}

async function proxy(request, env) {
    const method = request.method.toUpperCase();
    if (!["GET", "POST", "PATCH", "DELETE"].includes(method)) {
        return json({ ok: false, error: "不支持的请求方法" }, 405);
    }

    const built = buildUpstreamUrl(request, env);
    if (built.error) {
        return built.error;
    }

    // 只透传必要请求头，绝不透传 X-Admin-Password / Cookie / Authorization 等博客侧凭证，
    // 避免把博客后台口令泄露给圣诞树项目
    const headers = {
        "X-Admin-Key": built.key,
        "Accept": "application/json"
    };

    let body;
    if (BODY_METHODS.has(method)) {
        body = await request.text();
        const contentType = request.headers.get("Content-Type");
        if (contentType) {
            headers["Content-Type"] = contentType;
        }
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT);

    try {
        const res = await fetch(built.url, {
            method,
            headers,
            body,
            signal: controller.signal
        });

        const text = await res.text();
        let data;
        try {
            data = JSON.parse(text);
        } catch (e) {
            data = { ok: false, error: "上游返回非 JSON" };
        }

        return new Response(JSON.stringify(data), {
            status: res.status,
            headers: { "Content-Type": "application/json; charset=utf-8" }
        });
    } catch (e) {
        const timedOut = e && (e.name === "AbortError" || e.name === "TimeoutError");
        return json({ ok: false, error: timedOut ? "上游请求超时" : "上游请求失败" }, 502);
    } finally {
        clearTimeout(timer);
    }
}

export async function onRequest({ request, env }) {
    try {
        return await proxy(request, env);
    } catch (e) {
        return json({ ok: false, error: "代理处理失败" }, 500);
    }
}