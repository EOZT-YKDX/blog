/**
 * 评论公开接口
 * GET  /api/comments?page=contact —— 返回已审核评论（不含 email 等敏感字段）
 * POST /api/comments             —— 提交评论（蜜罐 + Turnstile 校验 + D1 限流，默认 pending）
 */

const ALLOWED_PAGES = new Set(["contact"]);
const RATE_LIMIT_WINDOW = 60; // 秒
const RATE_LIMIT_MAX = 3;     // 每 IP 每窗口最多提交次数
const TURNSTILE_ACTION = "submit"; // 与前端 renderTurnstile 的 action 保持一致

function json(data, status) {
    return new Response(JSON.stringify(data), {
        status: status || 200,
        headers: { "Content-Type": "application/json; charset=utf-8" }
    });
}

function clientIp(request) {
    return request.headers.get("CF-Connecting-IP") ||
        request.headers.get("x-forwarded-for") ||
        "unknown";
}

// IP 不落明文，只存 SHA-256 哈希用于限流
async function hashIp(ip) {
    const data = new TextEncoder().encode(ip);
    const digest = await crypto.subtle.digest("SHA-256", data);
    return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
}

function validEmail(email) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

// 写入侧净化：去除 NUL 与除 \n \r \t 外的控制字符、HTML 标签（保守匹配，保留 "a < b" 这类普通文本）。
// 渲染端已用 textContent 兜底，此处再净化一道，避免将来任何 innerHTML 渲染路径被注入。
function sanitizeText(value) {
    return String(value == null ? "" : value)
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
        .replace(/<[a-zA-Z/!][^>]*>/g, "")
        .trim();
}

// 服务端独立校验 Turnstile，不信任前端是否展示验证框
// 契约：success === true + action 匹配 + hostname 在白名单内
function expectedHostnames(env) {
    return new Set(
        String(env.TURNSTILE_HOSTNAMES || "")
            .split(",")
            .map((h) => h.trim())
            .filter(Boolean)
    );
}

async function verifyTurnstile(env, token, ip) {
    if (!env.TURNSTILE_SECRET) return false;
    if (typeof token !== "string" || token.length === 0 || token.length > 2048) return false;

    const hostnames = expectedHostnames(env);
    if (hostnames.size === 0) return false;

    const form = new URLSearchParams();
    form.set("secret", env.TURNSTILE_SECRET);
    form.set("response", token);
    if (ip && ip !== "unknown") form.set("remoteip", ip);

    try {
        const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: form
        });
        const data = await res.json();
        return data.success === true &&
            data.action === TURNSTILE_ACTION &&
            hostnames.has(data.hostname);
    } catch (error) {
        console.error("Turnstile siteverify 失败：", error);
        return false;
    }
}

// 固定窗口限流：基于 D1 原子 upsert，同一 IP 窗口内超过阈值则拒绝
async function checkRateLimit(env, ipHash) {
    const now = Math.floor(Date.now() / 1000);
    const windowStart = Math.floor(now / RATE_LIMIT_WINDOW) * RATE_LIMIT_WINDOW;

    try {
        // 同窗口累加，跨窗口重置为 1；ON CONFLICT 保证原子性
        await env.DB.prepare(
            "INSERT INTO rate_limits (ip_hash, window_start, count) VALUES (?1, ?2, 1) " +
            "ON CONFLICT(ip_hash) DO UPDATE SET " +
            "count = CASE WHEN window_start = ?2 THEN count + 1 ELSE 1 END, " +
            "window_start = ?2"
        ).bind(ipHash, windowStart).run();

        const row = await env.DB.prepare(
            "SELECT count FROM rate_limits WHERE ip_hash = ?1"
        ).bind(ipHash).first();

        return !row || row.count <= RATE_LIMIT_MAX;
    } catch (error) {
        // D1 异常时放行，交由 Turnstile 兜底，并在日志中暴露问题
        console.error("限流 D1 异常：", error);
        return true;
    }
}

export async function onRequestGet({ request, env }) {
    const url = new URL(request.url);
    const page = url.searchParams.get("page");

    // 只允许已登记的页面，防止读取到其它页面的评论
    if (!page || !ALLOWED_PAGES.has(page)) {
        return json({ comments: [] });
    }

    const { results } = await env.DB.prepare(
        "SELECT id, nickname, website, content, created_at FROM comments WHERE page_slug = ?1 AND status = 'approved' ORDER BY created_at DESC"
    ).bind(page).all();

    // 明确不返回 email / ip_hash
    return json({ comments: results });
}

export async function onRequestPost({ request, env }) {
    let body;
    try {
        body = await request.json();
    } catch (e) {
        return json({ ok: false, error: "请求格式错误" }, 400);
    }

    const nickname = sanitizeText(body.nickname);
    const email = sanitizeText(body.email);
    const website = sanitizeText(body.website);
    const content = sanitizeText(body.content);
    const honeypot = String(body.website2 || "").trim();
    const token = String(body.cf_turnstile_response || "");

    // 蜜罐：机器人误填则静默返回成功，但不写入
    if (honeypot) {
        return json({ ok: true });
    }

    if (!nickname || nickname.length > 50) {
        return json({ ok: false, error: "昵称不能为空且不超过 50 字" }, 400);
    }
    if (!content || content.length > 1000) {
        return json({ ok: false, error: "内容不能为空且不超过 1000 字" }, 400);
    }
    if (email && (!validEmail(email) || email.length > 200)) {
        return json({ ok: false, error: "邮箱格式不正确" }, 400);
    }
    if (website) {
        if (website.length > 200 || !/^https?:\/\/\S+$/i.test(website)) {
            return json({ ok: false, error: "网站地址需以 http:// 或 https:// 开头，且不含空格" }, 400);
        }
    }

    const ip = clientIp(request);
    const ipHash = await hashIp(ip);

    if (!(await checkRateLimit(env, ipHash))) {
        return json({ ok: false, error: "提交过于频繁，请稍后再试" }, 429);
    }

    if (!(await verifyTurnstile(env, token, ip))) {
        return json({ ok: false, error: "人机验证失败" }, 400);
    }

    // page_slug 白名单：仅 contact，其余统一归为 contact，杜绝任意页面写入
    const pageSlug = ALLOWED_PAGES.has(body.page_slug) ? body.page_slug : "contact";

    await env.DB.prepare(
        "INSERT INTO comments (page_slug, nickname, email, website, content, status, ip_hash) VALUES (?1, ?2, ?3, ?4, ?5, 'pending', ?6)"
    ).bind(pageSlug, nickname, email || null, website || null, content, ipHash).run();

    return json({ ok: true });
}